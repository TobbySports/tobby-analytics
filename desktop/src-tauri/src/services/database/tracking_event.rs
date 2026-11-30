// Evento de tracking de prueba (el boton del componente raiz). No existe en
// Metrica; queda aca hasta que tracking-engine produzca eventos reales.
use crate::state::{err, AppState};
use shared_types::TrackingEvent;
use tauri::State;

#[tauri::command]
pub fn add_event(state: State<AppState>, name: String, value: Option<f64>) -> Result<(), String> {
    let event = TrackingEvent {
        id: uuid_v4_lite(),
        name,
        value,
        timestamp_ms: chrono_now_ms(),
        metadata: serde_json::json!({}),
    };
    state.db()?.insert_event(&event).map_err(err)
}

// Placeholders livianos para no sumar dependencias extra en el scaffold inicial.
fn uuid_v4_lite() -> String {
    format!(
        "{:x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    )
}

fn chrono_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support::{self, Manager};

    #[test]
    fn add_event_guarda_sin_error() {
        let app = test_support::app();
        add_event(app.state(), "kickoff".into(), Some(1.5)).unwrap();
        add_event(app.state(), "gol".into(), None).unwrap();
    }
}
