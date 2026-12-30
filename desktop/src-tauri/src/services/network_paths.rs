//! Rutas de otros equipos de la red (`\\equipo\carpeta`). Con solo mirar una, Windows se conecta a
//! ese equipo y se identifica con el usuario: un proyecto o un preset ajeno no puede provocarlo sin
//! permiso. Quien guarda sus videos en un servidor lo permite una vez y se recuerda.
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, PoisonError};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const REMEMBERED: &str = "equipos-de-red.json";

/// Lo respondido en esta sesion, por equipo.
static ANSWERS: Mutex<Option<HashMap<String, bool>>> = Mutex::new(None);

/// Equipo de la red al que apunta la ruta, o `None` si es de este.
fn host_of(path: &str) -> Option<String> {
    let path = path.replace('/', "\\");
    let mut rest = path.strip_prefix("\\\\")?;
    if let Some(device) = rest.strip_prefix("?\\").or_else(|| rest.strip_prefix(".\\")) {
        // `\\?\C:\...` es de este equipo; `\\?\UNC\equipo\...`, no.
        rest = device
            .get(..4)
            .filter(|kind| kind.eq_ignore_ascii_case("UNC\\"))
            .map(|_| &device[4..])?;
    }
    let host = rest.trim_start_matches('\\').split('\\').next()?;
    (!host.is_empty()).then(|| host.to_lowercase())
}

/// Decide una vez por equipo: lo recordado, lo ya respondido o lo que diga `ask`.
fn decide(
    answers: &mut HashMap<String, bool>,
    host: &str,
    ask: impl FnOnce() -> bool,
) -> (bool, bool) {
    if let Some(&allowed) = answers.get(host) {
        return (allowed, false);
    }
    let allowed = ask();
    answers.insert(host.to_owned(), allowed);
    (allowed, allowed)
}

fn remembered(file: &Path) -> HashMap<String, bool> {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<String>>(&text).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|host| (host, true))
        .collect()
}

/// Error si la ruta es de otro equipo y el usuario no lo permite. Pregunta la primera vez: llamar
/// siempre fuera del hilo de la ventana.
pub fn check<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<(), String> {
    let Some(host) = host_of(path) else {
        return Ok(());
    };
    let file = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(REMEMBERED);
    // El candado se queda tomado mientras se pregunta: varias rutas del mismo equipo, una pregunta.
    let mut answers = ANSWERS.lock().unwrap_or_else(PoisonError::into_inner);
    let answers = answers.get_or_insert_with(|| remembered(&file));
    let (allowed, new) = decide(answers, &host, || {
        app.dialog()
            .message(format!(
                "El proyecto quiere abrir archivos del equipo «{host}» de la red. Permítelo solo si conoces ese equipo.\n\nSi lo permites, Tobby no volverá a preguntar por él."
            ))
            .title("Archivos de otro equipo")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Permitir".into(),
                "No permitir".into(),
            ))
            .blocking_show()
    });
    if new {
        let hosts: Vec<&String> = answers.iter().filter(|(_, ok)| **ok).map(|(h, _)| h).collect();
        if let Ok(text) = serde_json::to_string(&hosts) {
            let _ = std::fs::write(&file, text);
        }
    }
    if allowed {
        Ok(())
    } else {
        Err(format!("No permitiste abrir archivos del equipo «{host}»"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconoce_las_rutas_de_otro_equipo() {
        for path in [
            r"\\Servidor\videos\a.mp4",
            "//servidor/videos/a.mp4",
            r"\\?\UNC\servidor\videos\a.mp4",
            r"\\.\unc\SERVIDOR\a.mp4",
            r"/\servidor/a.png",
        ] {
            assert_eq!(host_of(path).as_deref(), Some("servidor"), "{path}");
        }
        for path in [r"C:\videos\a.mp4", "D:/a.mp4", r"\\?\C:\a.mp4", "a.mp4", "/a.mp4", ""] {
            assert_eq!(host_of(path), None, "{path}");
        }
    }

    #[test]
    fn pregunta_una_vez_por_equipo() {
        let mut answers = HashMap::from([("conocido".to_owned(), true)]);
        assert_eq!(decide(&mut answers, "conocido", || panic!()), (true, false));
        assert_eq!(decide(&mut answers, "raro", || false), (false, false));
        assert_eq!(decide(&mut answers, "raro", || panic!()), (false, false));
        assert_eq!(decide(&mut answers, "nuevo", || true), (true, true));
        assert_eq!(decide(&mut answers, "nuevo", || panic!()), (true, false));
    }
}
