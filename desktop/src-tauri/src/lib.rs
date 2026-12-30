// Shell de Tauri: solo arma el estado y registra los comandos. La logica vive
// en `services/` (espejo de `core/services/` de Metrica Nexus).
mod close_guard;
mod services;
mod state;

use core_db::local_storage::LocalStore;
use core_db::Db;
use services::database::{tracking_event, workspace_databases, workspace_files};
use services::{
    capture_devices, communication, container, export, file_system, fonts, live_recorder,
    local_storage::storage, media, media_process, recording, video_conversion,
};
use state::AppState;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::Manager;

// Pasos del cierre (con hora y proceso) en `<registros de la app>/cierre.log`;
// `TOBBY_CLOSE_DEBUG=<archivo>` cambia el destino. Solo eventos de ventana y salida, sin
// datos del usuario. Con el se encontro por que a veces no cerraba (ver `close_guard`).
const CLOSE_LOG_LIMIT: u64 = 256 * 1024;
static EXIT_OBSERVED: AtomicBool = AtomicBool::new(false);

/// Muestra u oculta la barra de menús de la ventana. Oculta, sus teclas siguen funcionando.
#[tauri::command]
fn show_menu_bar(window: tauri::WebviewWindow, visible: bool) -> Result<(), String> {
    let changed = if visible {
        window.show_menu()
    } else {
        window.hide_menu()
    };
    changed.map_err(|error| error.to_string())
}

fn close_debug<R: tauri::Runtime>(app: &tauri::AppHandle<R>, message: &str) {
    use std::io::Write;
    let path = match std::env::var_os("TOBBY_CLOSE_DEBUG") {
        Some(path) => std::path::PathBuf::from(path),
        None => match app.path().app_log_dir() {
            Ok(dir) => {
                let _ = std::fs::create_dir_all(&dir);
                dir.join("cierre.log")
            }
            Err(_) => return,
        },
    };
    // Tope de tamaño: al pasarlo se empieza de nuevo.
    let restart = std::fs::metadata(&path)
        .map(|m| m.len() > CLOSE_LOG_LIMIT)
        .unwrap_or(false);
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!restart)
        .truncate(restart)
        .open(&path);
    if let Ok(mut file) = file {
        let _ = writeln!(file, "{ms} pid={} {message}", std::process::id());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { .. } => close_debug(
                window.app_handle(),
                &format!("window '{}' CloseRequested", window.label()),
            ),
            tauri::WindowEvent::Destroyed => {
                close_debug(
                    window.app_handle(),
                    &format!("window '{}' Destroyed", window.label()),
                );
                // Las demás ventanas (segunda pantalla, Showcase) dependen de la principal: se
                // cierran con ella, para que no quede ninguna huérfana con el proceso vivo.
                // También se cierran las fuentes de captura: la grabación en curso queda bien
                // cerrada y no queda ningún FFmpeg vivo ocupando la cámara o el puerto RTMP.
                if window.label() == "main" {
                    for (label, other) in window.app_handle().webview_windows() {
                        if label != "main" {
                            let _ = other.destroy();
                        }
                    }
                    live_recorder::close_all();
                }
            }
            _ => {}
        })
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            close_guard::protect_event_window(app.handle());

            let data_dir = app
                .path()
                .app_data_dir()
                .expect("no se pudo resolver el directorio de datos de la app");
            std::fs::create_dir_all(&data_dir).ok();

            let db = Db::open(data_dir.join("tobby-analytics.sqlite3").to_str().unwrap())
                .expect("no se pudo abrir la base local");
            let storage = LocalStore::open_file(&data_dir.join("storage.sqlite3"))
                .expect("no se pudo abrir el local-storage");

            app.manage(AppState::new(db, storage));
            app.manage(Arc::new(media_process::MediaProcesses::default()));
            app.manage(Arc::new(recording::Recordings::default()));
            app.manage(Arc::new(communication::LocalRoom::default()));
            app.manage(Arc::new(
                services::tracking::automated_tracking::PlayerTrackingJobs::default(),
            ));
            app.manage(Arc::new(
                services::tracking::player_tracking::PlayerFollowJobs::default(),
            ));
            app.manage(Arc::new(
                services::tracking::field_calibration::FieldCalibrationJobs::default(),
            ));
            // Listas HLS de una captura compartida que quedó a medias en la sesión anterior.
            live_recorder::cleanup_stale_hls();
            // Carpetas de «Compartir al móvil» de sesiones anteriores.
            communication::cleanup_stale_share_dirs();
            services::ffmpeg::warm_up();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            show_menu_bar,
            tracking_event::add_event,
            // database/
            workspace_databases::open_workspace_databases,
            workspace_databases::close_workspace_databases,
            workspace_databases::workspace_db_get_all,
            workspace_databases::workspace_db_put,
            workspace_databases::workspace_db_apply,
            workspace_databases::workspace_db_remove,
            workspace_databases::workspace_db_remove_all,
            workspace_databases::workspace_db_purge,
            workspace_files::read_workspace_file,
            workspace_files::write_workspace_file,
            workspace_files::get_workspace_id,
            workspace_files::get_workspace_folder_availability,
            workspace_files::repair_workspace,
            workspace_files::restore_workspace_repair_backup,
            workspace_files::remove_workspace_folder,
            // local-storage/
            storage::local_storage_get,
            storage::local_storage_put,
            storage::local_storage_remove,
            storage::local_storage_backup,
            storage::local_storage_restore,
            // archivos
            file_system::path_exists,
            file_system::remove_path,
            file_system::ensure_dir,
            file_system::write_text_file,
            file_system::read_text_file,
            file_system::read_binary_file_base64,
            file_system::write_preset_asset,
            file_system::copy_file,
            file_system::move_path,
            file_system::open_folder,
            file_system::reveal_in_folder,
            fonts::system_fonts,
            // media
            media::probe_media,
            media::allow_media_file,
            // export, conversion y miniaturas (FFmpeg)
            export::export_video_start,
            services::frame_source::export_frames_open,
            export::export_video_frame,
            export::export_video_finish,
            video_conversion::convert_video_start,
            video_conversion::trim_video_start,
            video_conversion::media_thumbnail,
            media_process::media_process_cancel,
            // seguimiento de jugadores (tracking-engine)
            services::tracking::automated_tracking::analysis_give_way,
            services::tracking::automated_tracking::player_tracking_start,
            services::tracking::automated_tracking::player_tracking_cancel,
            services::tracking::automated_tracking::player_tracking_status,
            services::tracking::player_tracking::player_follow_snap,
            services::tracking::player_tracking::player_follow_start,
            services::tracking::player_tracking::player_follow_cancel,
            services::tracking::field_calibration::field_calibration_start,
            services::tracking::field_calibration::field_calibration_cancel,
            services::tracking::field_calibration::field_calibration_status,
            services::tracking::field_calibration::field_calibration_save_manual,
            services::tracking::field_calibration::field_calibration_improve_frame,
            services::tracking::field_calibration::field_calibration_repropagate,
            services::tracking::surface::surface_import_json,
            services::tracking::surface::surface_read,
            recording::recording_start,
            recording::recording_write,
            recording::recording_finish,
            recording::recording_cancel,
            recording::recording_recover,
            capture_devices::capture_device_list,
            capture_devices::capture_device_settings,
            live_recorder::live_open,
            live_recorder::live_close,
            live_recorder::live_preview,
            live_recorder::live_probe_url,
            live_recorder::live_disk_free,
            live_recorder::live_server_address,
            live_recorder::live_start,
            live_recorder::live_pause,
            live_recorder::live_resume,
            live_recorder::live_status,
            live_recorder::live_stop,
            communication::local_room_start,
            communication::local_room_stop,
            communication::local_room_info,
            communication::local_room_publish,
            communication::local_room_send,
            communication::local_room_live_start,
            communication::local_room_live_stop,
            communication::local_room_video_start,
            communication::local_room_video_stop,
            communication::local_room_share,
            communication::local_room_forget_devices,
            container::write_container_file,
            container::import_container_file,
            container::make_temp_dir,
            close_guard::quit_now,
            services::coding::read_coding_file,
            services::coding::sequences::merge_coding_sequences,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { code, .. } => {
                close_debug(app, &format!("ExitRequested code={code:?}"));
                if app.webview_windows().is_empty() {
                    let app = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(8));
                        if !EXIT_OBSERVED.load(Ordering::SeqCst) {
                            close_debug(&app, "Exit watchdog: proceso sin ventanas");
                            std::process::exit(0);
                        }
                    });
                }
            }
            tauri::RunEvent::Exit => {
                EXIT_OBSERVED.store(true, Ordering::SeqCst);
                close_debug(app, "Exit");
            }
            tauri::RunEvent::Ready => {
                close_debug(app, &format!("Ready v{}", app.package_info().version))
            }
            _ => {}
        });
}
