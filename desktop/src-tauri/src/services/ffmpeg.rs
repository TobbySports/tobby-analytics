// FFmpeg incluido en la app (Fase 7). Tauri copia `binaries/ffmpeg-<target>`
// y `binaries/ffprobe-<target>` al lado del ejecutable (en desarrollo y en el
// instalador), sin el sufijo del target. Para probar con otro FFmpeg se puede
// definir `TOBBY_FFMPEG` / `TOBBY_FFPROBE`.
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
const EXE_SUFFIX: &str = ".exe";
#[cfg(not(windows))]
const EXE_SUFFIX: &str = "";

/// `binaries/` del proyecto (para los tests, que no corren al lado del .exe).
fn project_binary(name: &str) -> Option<PathBuf> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries");
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(&format!("{name}-")) && n.ends_with(EXE_SUFFIX))
        })
}

/// Ruta de `ffmpeg` o `ffprobe`: variable de entorno, al lado del ejecutable,
/// en `binaries/` del proyecto o, como ultimo recurso, el del PATH.
pub fn tool_path(name: &str) -> PathBuf {
    let env = format!("TOBBY_{}", name.to_uppercase());
    if let Some(path) = std::env::var_os(env) {
        return PathBuf::from(path);
    }
    let beside_exe = std::env::current_exe().ok().and_then(|exe| {
        exe.parent()
            .map(|dir| dir.join(format!("{name}{EXE_SUFFIX}")))
    });
    if let Some(path) = beside_exe.filter(|p| p.is_file()) {
        return path;
    }
    project_binary(name).unwrap_or_else(|| PathBuf::from(name))
}

/// Comando de FFmpeg sin ventana de consola (en Windows abriria una por proceso).
pub fn command(name: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(tool_path(name));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// FFmpeg para trabajos largos en segundo plano (analisis, conversiones, miniaturas): cede el
/// procesador a la ventana y al video. No es para grabar en vivo ni para exportar.
pub fn background_command(name: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = command(name);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    command
}

/// Lanza una vez `ffprobe -version` y `ffmpeg -version` en segundo plano, con
/// prioridad baja: Windows carga los binarios (228 MB cada uno) y el antivirus los
/// revisa ahora, no en la primera importacion (arranque en frio medido: ~14 s).
pub fn warm_up() {
    let _ = std::thread::Builder::new()
        .name("ffmpeg-warm-up".into())
        .spawn(|| {
            for name in ["ffprobe", "ffmpeg"] {
                let mut warm = command(name);
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                    const IDLE_PRIORITY_CLASS: u32 = 0x0000_0040;
                    warm.creation_flags(CREATE_NO_WINDOW | IDLE_PRIORITY_CLASS);
                }
                let _ = warm
                    .arg("-version")
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status();
            }
        });
}

/// Lee una linea de `-progress`: devuelve los milisegundos procesados
/// (`out_time_us`/`out_time_ms`, ambos en microsegundos en FFmpeg).
pub fn parse_progress_line(line: &str) -> Option<f64> {
    let (key, value) = line.trim().split_once('=')?;
    match key {
        "out_time_us" | "out_time_ms" => value
            .parse::<f64>()
            .ok()
            .filter(|v| *v >= 0.0)
            .map(|us| us / 1000.0),
        _ => None,
    }
}

/// Segundos con 3 decimales para los argumentos de FFmpeg.
pub fn seconds(ms: f64) -> String {
    format!("{:.3}", ms.max(0.0) / 1000.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lee_el_progreso_en_milisegundos() {
        assert_eq!(parse_progress_line("out_time_us=2500000"), Some(2500.0));
        assert_eq!(parse_progress_line("out_time_ms=1000"), Some(1.0));
        assert_eq!(parse_progress_line("out_time_us=N/A"), None);
        assert_eq!(parse_progress_line("progress=continue"), None);
    }

    #[test]
    fn segundos_con_tres_decimales() {
        assert_eq!(seconds(1234.5), "1.234");
        assert_eq!(seconds(-5.0), "0.000");
    }

    #[test]
    fn encuentra_ffmpeg() {
        // Con los binarios preparados (o FFmpeg en el PATH) responde la version.
        let output = command("ffmpeg").arg("-version").output();
        if let Ok(output) = output {
            assert!(String::from_utf8_lossy(&output.stdout).contains("ffmpeg version"));
        }
    }
}
