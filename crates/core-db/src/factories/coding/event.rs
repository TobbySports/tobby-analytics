use shared_types::models::database::coding_code::Code;
use shared_types::models::database::coding_event::CodingEvent;
use uuid::Uuid;

/// Arma un evento al tocar un "code" en el momento `time_ms` del video.
/// Usa el pre/post time del code para calcular el rango, y lo corrige si
/// queda invertido (duracion negativa).
pub fn create_coding_event(timeline_id: &str, code: &Code, time_ms: Option<f64>) -> CodingEvent {
    let current_time = time_ms.unwrap_or(0.0);
    let pre_time = if code.has_pre_time {
        code.pre_time_ms
    } else {
        0.0
    };
    let computed_start = (current_time - pre_time).max(0.0);
    let computed_end = if code.has_post_time {
        current_time + code.post_time_ms
    } else {
        computed_start
    };
    let (start_time_ms, end_time_ms) = if computed_start > computed_end {
        (computed_end, computed_start)
    } else {
        (computed_start, computed_end)
    };

    CodingEvent {
        id: format!("coding-event|{}", Uuid::new_v4()),
        code_id: code.id.clone(),
        timeline_id: timeline_id.to_string(),
        start_time_ms,
        event_time_ms: (start_time_ms + end_time_ms) * 0.5,
        end_time_ms,
        color: code.event_color.clone(),
        notes: String::new(),
    }
}
