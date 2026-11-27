use serde::{Deserialize, Serialize};
pub mod sequences;
use std::path::Path;

#[derive(Debug, Deserialize, Serialize)]
pub struct Label {
    #[serde(default)]
    group: String,
    text: String,
}

#[derive(Debug, Deserialize)]
struct Instance {
    code: String,
    start: f64,
    end: f64,
    #[serde(default)]
    notes: String,
    #[serde(rename = "label", default)]
    labels: Vec<Label>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedEvent {
    code: String,
    start_ms: f64,
    end_ms: f64,
    notes: String,
    labels: Vec<Label>,
}

#[derive(Debug, Serialize)]
pub struct CodingFile {
    name: String,
    codes: Vec<String>,
    events: Vec<ImportedEvent>,
}

#[derive(Deserialize, Default)]
struct Instances {
    #[serde(default)]
    instance: Vec<Instance>,
}

#[derive(Deserialize, Default)]
struct Rows {
    #[serde(default)]
    row: Vec<Row>,
}

#[derive(Deserialize)]
struct Row {
    code: String,
}

#[derive(Deserialize)]
struct XmlFile {
    #[serde(rename = "ALL_INSTANCES")]
    instances: Option<Instances>,
    #[serde(rename = "ROWS")]
    rows: Option<Rows>,
}

fn parse_file(path: &Path) -> Result<CodingFile, String> {
    let content = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let text = content.trim_start_matches('\u{feff}');
    let mut codes = Vec::new();
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let records = match extension.as_str() {
        "xml" => {
            let xml: XmlFile = quick_xml::de::from_str(text).map_err(|e| format!("XML: {e}"))?;
            if xml.instances.is_none() && xml.rows.is_none() {
                return Err("El XML debe contener ALL_INSTANCES o ROWS".into());
            }
            codes.extend(
                xml.rows
                    .unwrap_or_default()
                    .row
                    .into_iter()
                    .map(|r| r.code.trim().to_owned()),
            );
            xml.instances.unwrap_or_default().instance
        }
        "csv" => {
            let mut reader = csv::ReaderBuilder::new()
                .trim(csv::Trim::Headers)
                .from_reader(text.as_bytes());
            let headers = reader.headers().map_err(|e| e.to_string())?.clone();
            let index = |name: &str| headers.iter().position(|h| h.eq_ignore_ascii_case(name));
            let required =
                |name: &str| index(name).ok_or_else(|| format!("Falta la columna '{name}'"));
            let (code, start, end) = (required("code")?, required("start")?, required("end")?);
            let mut records = Vec::new();
            for (i, result) in reader.records().enumerate() {
                let row = result.map_err(|e| e.to_string())?;
                let time = |col: usize| {
                    row[col]
                        .trim()
                        .parse::<f64>()
                        .map_err(|_| format!("Tiempo invalido en registro {}", i + 1))
                };
                records.push(Instance {
                    code: row[code].to_owned(),
                    start: time(start)?,
                    end: time(end)?,
                    notes: index("notes")
                        .map(|n| row[n].to_owned())
                        .unwrap_or_default(),
                    labels: vec![],
                });
            }
            records
        }
        _ => return Err("Elige un archivo XML o CSV".into()),
    };
    let mut events = Vec::with_capacity(records.len());
    let mut seen = std::collections::HashSet::new();
    codes.retain(|name| !name.is_empty() && seen.insert(name.clone()));
    for (i, record) in records.into_iter().enumerate() {
        let code = record.code.trim().to_owned();
        let (start_ms, end_ms) = (record.start * 1000.0, record.end * 1000.0);
        if code.is_empty()
            || !start_ms.is_finite()
            || !end_ms.is_finite()
            || start_ms < 0.0
            || end_ms < start_ms
        {
            return Err(format!(
                "Código o intervalo inválido en el registro {}",
                i + 1
            ));
        }
        if seen.insert(code.clone()) {
            codes.push(code.clone());
        }
        events.push(ImportedEvent {
            code,
            start_ms,
            end_ms,
            notes: record.notes,
            labels: record.labels,
        });
    }
    Ok(CodingFile {
        name: path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        codes,
        events,
    })
}

#[tauri::command]
pub async fn read_coding_file(path: String) -> Result<CodingFile, String> {
    tauri::async_runtime::spawn_blocking(move || parse_file(Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support::temp_dir;

    #[test]
    fn xml_incluye_filas_sin_eventos_y_etiquetas() {
        let file = temp_dir().join("sesion.XML");
        std::fs::write(&file, "<file><ROWS><row><code>Tiro</code></row></ROWS><ALL_INSTANCES><instance><code>Pase</code><start>1.25</start><end>3</end><label><group>Pie</group><text>Izquierdo</text></label></instance></ALL_INSTANCES></file>").unwrap();
        let result = parse_file(&file).unwrap();
        assert_eq!(result.codes, ["Tiro", "Pase"]);
        assert_eq!(result.events[0].start_ms, 1250.0);
        assert_eq!(result.events[0].labels[0].group, "Pie");
    }

    #[test]
    fn csv_preserva_notas_y_rechaza_un_intervalo_invalido() {
        let file = temp_dir().join("sesion.csv");
        std::fs::write(
            &file,
            "Code,start,end,notes\r\nPase,0,2,\"a,b\nsegunda linea\"",
        )
        .unwrap();
        assert_eq!(
            parse_file(&file).unwrap().events[0].notes,
            "a,b\nsegunda linea"
        );
        std::fs::write(&file, "Code,start,end\nPase,0,2\nTiro,3,2").unwrap();
        assert!(parse_file(&file).is_err());
    }
}
