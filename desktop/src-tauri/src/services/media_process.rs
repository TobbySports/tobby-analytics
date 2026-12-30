// Procesos largos de FFmpeg (exportar, convertir): uno por id, con progreso
// por eventos (`media-process`) y cancelacion. El frontend arma la cola; aca
// solo se corre cada proceso.
use super::ffmpeg;
use super::media;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Runtime};

pub const PROGRESS_EVENT: &str = "media-process";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProcessStatus {
    Running,
    Finished,
    Canceled,
    Error,
}

/// Lo que recibe el frontend en cada aviso.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessEvent {
    pub id: String,
    pub status: ProcessStatus,
    /// 0..1
    pub progress: f64,
    pub output_path: String,
    pub message: Option<String>,
}

struct Job {
    child: Arc<Mutex<Child>>,
    /// Entrada de cuadros (solo al exportar con dibujos).
    stdin: Option<ChildStdin>,
    /// Ultimo cuadro enviado: un cuadro vacio repite este.
    last_frame: Vec<u8>,
    canceled: Arc<AtomicBool>,
}

/// Procesos en curso (estado de Tauri).
#[derive(Default)]
pub struct MediaProcesses {
    jobs: Mutex<HashMap<String, Job>>,
}

impl MediaProcesses {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, HashMap<String, Job>>, String> {
        self.jobs.lock().map_err(|e| e.to_string())
    }

    /// Arranca FFmpeg con esos argumentos y avisa el progreso sobre `total_ms`.
    pub fn spawn<R: Runtime>(
        self: &Arc<Self>,
        app: AppHandle<R>,
        id: String,
        args: Vec<String>,
        total_ms: f64,
        output_path: PathBuf,
        with_stdin: bool,
    ) -> Result<(), String> {
        let mut jobs = self.lock()?;
        if jobs.contains_key(&id) {
            return Err(format!("el proceso '{id}' ya esta en curso"));
        }
        if output_path.exists() {
            return Err(format!(
                "ya existe '{}'; elige otra carpeta o nombre para no reemplazarlo",
                output_path.display()
            ));
        }
        if let Some(dir) = output_path.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| format!("no se pudo crear '{}': {e}", dir.display()))?;
        }
        // Exportar recibe los cuadros por la entrada y va a su ritmo; convertir y recortar, por detras.
        let tool = if with_stdin { ffmpeg::command } else { ffmpeg::background_command };
        let mut command: Command = tool("ffmpeg");
        command.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-progress",
            "pipe:1",
            "-nostats",
        ]);
        // Sin cuadros por la entrada, FFmpeg no debe leerla (`-nostdin`).
        if !with_stdin {
            command.arg("-nostdin");
        }
        command
            .args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(if with_stdin {
                Stdio::piped()
            } else {
                Stdio::null()
            });
        let mut child = command
            .spawn()
            .map_err(|e| format!("no se pudo ejecutar FFmpeg: {e}"))?;
        let stdout = child.stdout.take().ok_or("FFmpeg sin salida")?;
        let stderr = child.stderr.take().ok_or("FFmpeg sin salida de errores")?;
        let stdin = child.stdin.take();
        let child = Arc::new(Mutex::new(child));
        let canceled = Arc::new(AtomicBool::new(false));
        jobs.insert(
            id.clone(),
            Job {
                child: child.clone(),
                stdin,
                last_frame: Vec::new(),
                canceled: canceled.clone(),
            },
        );
        drop(jobs);

        let output = output_path.to_string_lossy().to_string();
        let emit = {
            let app = app.clone();
            let id = id.clone();
            let output = output.clone();
            move |status: ProcessStatus, progress: f64, message: Option<String>| {
                let _ = app.emit(
                    PROGRESS_EVENT,
                    ProcessEvent {
                        id: id.clone(),
                        status,
                        progress,
                        output_path: output.clone(),
                        message,
                    },
                );
            }
        };
        emit(ProcessStatus::Running, 0.0, None);

        // Errores: se guardan los ultimos para explicar una falla.
        let errors = Arc::new(Mutex::new(String::new()));
        let errors_reader = {
            let errors = errors.clone();
            std::thread::spawn(move || {
                let mut text = String::new();
                let _ = BufReader::new(stderr).read_to_string(&mut text);
                if let Ok(mut e) = errors.lock() {
                    *e = text
                        .chars()
                        .rev()
                        .take(2000)
                        .collect::<Vec<_>>()
                        .into_iter()
                        .rev()
                        .collect();
                }
            })
        };
        let processes = self.clone();
        std::thread::spawn(move || {
            let mut last = -1.0;
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(done) = ffmpeg::parse_progress_line(&line) {
                    let progress = if total_ms > 0.0 {
                        (done / total_ms).clamp(0.0, 0.999)
                    } else {
                        0.0
                    };
                    // Avisa cada 1 % como mucho.
                    if progress - last >= 0.01 {
                        last = progress;
                        emit(ProcessStatus::Running, progress, None);
                    }
                }
            }
            let _ = errors_reader.join();
            let status = child.lock().ok().and_then(|mut c| c.wait().ok());
            if let Ok(mut jobs) = processes.jobs.lock() {
                jobs.remove(&id);
            }
            if canceled.load(Ordering::SeqCst) {
                let _ = std::fs::remove_file(&output_path);
                emit(ProcessStatus::Canceled, 0.0, None);
            } else if status.is_some_and(|s| s.success()) {
                let valid = media::probe(&output_path).and_then(|actual| {
                    let tolerance = (total_ms * 0.05).clamp(500.0, 3000.0);
                    if !actual.has_video || actual.duration_ms + tolerance < total_ms {
                        Err(format!("el archivo generado está incompleto: se esperaban {:.1} s y contiene {:.1} s", total_ms / 1000.0, actual.duration_ms / 1000.0))
                    } else { Ok(()) }
                });
                match valid {
                    Ok(()) => emit(ProcessStatus::Finished, 1.0, None),
                    Err(error) => {
                        let _ = std::fs::remove_file(&output_path);
                        emit(ProcessStatus::Error, 0.0, Some(error));
                    }
                }
            } else {
                let _ = std::fs::remove_file(&output_path);
                let message = errors
                    .lock()
                    .map(|e| e.trim().to_string())
                    .unwrap_or_default();
                emit(
                    ProcessStatus::Error,
                    0.0,
                    Some(if message.is_empty() {
                        "FFmpeg termino con error".into()
                    } else {
                        message
                    }),
                );
            }
        });
        Ok(())
    }

    /// Escribe un cuadro RGBA (vacio = repetir el anterior).
    pub fn write_frame(&self, id: &str, frame: Vec<u8>) -> Result<(), String> {
        // Se saca la entrada del mapa para no bloquear a los demas mientras se escribe.
        let (mut stdin, previous) = {
            let mut jobs = self.lock()?;
            let job = jobs
                .get_mut(id)
                .ok_or_else(|| format!("el proceso '{id}' no esta en curso"))?;
            (
                job.stdin.take().ok_or("el proceso no recibe cuadros")?,
                std::mem::take(&mut job.last_frame),
            )
        };
        let data = if frame.is_empty() { previous } else { frame };
        let result = stdin
            .write_all(&data)
            .map_err(|e| format!("FFmpeg dejo de recibir cuadros: {e}"));
        let mut jobs = self.lock()?;
        if let Some(job) = jobs.get_mut(id) {
            job.stdin = Some(stdin);
            job.last_frame = data;
        }
        result
    }

    /// Ya no hay mas cuadros: FFmpeg termina de escribir el archivo.
    pub fn finish_frames(&self, id: &str) -> Result<(), String> {
        let mut jobs = self.lock()?;
        if let Some(job) = jobs.get_mut(id) {
            job.stdin = None;
            job.last_frame = Vec::new();
        }
        Ok(())
    }

    pub fn cancel(&self, id: &str) -> Result<bool, String> {
        let mut jobs = self.lock()?;
        let Some(job) = jobs.get_mut(id) else {
            return Ok(false);
        };
        job.canceled.store(true, Ordering::SeqCst);
        job.stdin = None;
        if let Ok(mut child) = job.child.lock() {
            let _ = child.kill();
        }
        Ok(true)
    }
}

/// Cancela un export o una conversion en curso.
#[tauri::command]
pub fn media_process_cancel(
    id: String,
    processes: tauri::State<'_, Arc<MediaProcesses>>,
) -> Result<bool, String> {
    processes.cancel(&id)
}
