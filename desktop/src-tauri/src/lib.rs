use core_db::Db;
use shared_types::TrackingEvent;
use std::sync::Mutex;
use tauri::{Manager, State};

struct AppState {
    db: Mutex<Db>,
}

#[tauri::command]
fn add_event(state: State<AppState>, name: String, value: Option<f64>) -> Result<(), String> {
    let event = TrackingEvent {
        id: uuid_v4_lite(),
        name,
        value,
        timestamp_ms: chrono_now_ms(),
        metadata: serde_json::json!({}),
    };
    state
        .db
        .lock()
        .map_err(|e| e.to_string())?
        .insert_event(&event)
        .map_err(|e| e.to_string())
}

// Placeholders livianos para no sumar dependencias extra en el scaffold inicial.
fn uuid_v4_lite() -> String {
    format!("{:x}", std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos())
}

fn chrono_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let db_path = app
                .path()
                .app_data_dir()
                .expect("no se pudo resolver el directorio de datos de la app")
                .join("tobby-analytics.sqlite3");
            std::fs::create_dir_all(db_path.parent().unwrap()).ok();

            let db = Db::open(db_path.to_str().unwrap()).expect("no se pudo abrir la base local");
            app.manage(AppState { db: Mutex::new(db) });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![add_event])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
