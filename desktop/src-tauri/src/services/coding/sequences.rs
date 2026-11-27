use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    code_id: String,
    start_time: f64,
    end_time: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    ordered: bool,
    strict: bool,
    max_gap: Option<f64>,
    interrupt_on_foreign_event: bool,
}

/// Los indices apuntan al snapshot recibido. Las notas y las etiquetas se quedan en el cliente.
fn group_events(
    events: &[Event],
    codes: &[String],
    rules: &Rules,
) -> Result<Vec<Vec<usize>>, String> {
    let ranks: HashMap<_, _> = codes
        .iter()
        .enumerate()
        .map(|(i, code)| (code, i))
        .collect();
    if ranks.len() != codes.len()
        || rules
            .max_gap
            .is_some_and(|gap| !gap.is_finite() || gap < 0.0)
    {
        return Err("Reglas de union invalidas".into());
    }
    let mut indices: Vec<_> = (0..events.len()).collect();
    for event in events {
        if !event.start_time.is_finite()
            || !event.end_time.is_finite()
            || event.end_time < event.start_time
        {
            return Err("Intervalo de evento invalido".into());
        }
    }
    indices.sort_by(|a, b| events[*a].start_time.total_cmp(&events[*b].start_time));
    let mut result = Vec::new();
    let mut sequence: Vec<usize> = Vec::new();
    let mut seen = HashSet::new();
    let mut last_rank = 0;
    let mut foreign_start: Option<f64> = None;
    let mut finish = |sequence: &mut Vec<usize>| {
        if sequence.len() >= 2 && (!rules.strict || sequence.len() == codes.len()) {
            result.push(std::mem::take(sequence));
        } else {
            sequence.clear();
        }
    };
    for index in indices {
        let event = &events[index];
        let Some(&rank) = ranks.get(&event.code_id) else {
            foreign_start = Some(event.start_time);
            continue;
        };
        if let Some(&previous) = sequence.last() {
            let previous = &events[previous];
            let interrupted = rules.interrupt_on_foreign_event
                && foreign_start
                    .is_some_and(|time| time > previous.start_time && time < event.start_time);
            let out_of_order =
                rules.ordered && (rank <= last_rank || (rules.strict && rank != last_rank + 1));
            if interrupted
                || out_of_order
                || seen.contains(&rank)
                || rules
                    .max_gap
                    .is_some_and(|gap| event.start_time - previous.end_time > gap)
            {
                finish(&mut sequence);
                seen.clear();
            }
        }
        if sequence.is_empty() && rules.ordered && rules.strict && rank != 0 {
            continue;
        }
        last_rank = rank;
        seen.insert(rank);
        sequence.push(index);
        if sequence.len() == codes.len() {
            finish(&mut sequence);
            seen.clear();
        }
    }
    finish(&mut sequence);
    Ok(result)
}

#[tauri::command]
pub async fn merge_coding_sequences(
    events: Vec<Event>,
    codes: Vec<String>,
    rules: Rules,
) -> Result<Vec<Vec<usize>>, String> {
    tauri::async_runtime::spawn_blocking(move || group_events(&events, &codes, &rules))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orden_estricto_interrupciones_y_huecos() {
        let codes = vec!["a".into(), "b".into()];
        let events = [
            ("b", 6.),
            ("a", 1.),
            ("x", 2.),
            ("b", 3.),
            ("a", 5.),
            ("a", 8.),
            ("b", 24.),
        ]
        .map(|(code, start)| Event {
            code_id: code.into(),
            start_time: start,
            end_time: start + 1.,
        });
        let mut rules = Rules {
            ordered: true,
            strict: true,
            max_gap: Some(2.),
            interrupt_on_foreign_event: true,
        };
        assert_eq!(group_events(&events, &codes, &rules).unwrap(), [vec![4, 0]]);
        rules.interrupt_on_foreign_event = false;
        assert_eq!(
            group_events(&events, &codes, &rules).unwrap(),
            [vec![1, 3], vec![4, 0]]
        );
    }
}
