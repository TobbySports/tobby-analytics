//! Fuentes instaladas en el sistema, para los textos de los dibujos.
//!
//! Como la referencia: cada archivo .ttf/.otf se identifica por su familia y
//! subfamilia ("Impact" + "Regular" → `impact|regular`), en minúsculas y con
//! guiones en lugar de espacios. Así los textos que piden la fuente "impact"
//! usan la Impact de Windows.
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Una fuente del sistema.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemFont {
    pub id: String,
    pub family_id: String,
    pub family_name: String,
    pub typeface_id: String,
    pub typeface_name: String,
    pub path: String,
}

/// "Arial Black" → "arial-black" (como la referencia).
pub fn partial_id(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join("-")
        .to_lowercase()
}

/// Familia y subfamilia de un archivo de fuente (nombres 1 y 2 de la tabla `name`).
pub fn read_font_names(data: &[u8]) -> Option<(String, String)> {
    let face = ttf_parser::Face::parse(data, 0).ok()?;
    let mut family = None;
    let mut subfamily = None;
    for name in face.names() {
        if !name.is_unicode() {
            continue;
        }
        let Some(text) = name.to_string() else {
            continue;
        };
        // Se prefiere el nombre en inglés (Windows, en-US = 0x0409).
        let english = name.language_id == 0x0409;
        match name.name_id {
            ttf_parser::name_id::FAMILY if family.is_none() || english => family = Some(text),
            ttf_parser::name_id::SUBFAMILY if subfamily.is_none() || english => {
                subfamily = Some(text)
            }
            _ => {}
        }
    }
    Some((family?, subfamily.unwrap_or_else(|| "Regular".into())))
}

/// Fuentes de las carpetas dadas (sin repetir identificador: gana la primera).
pub fn scan_fonts(dirs: &[PathBuf]) -> Vec<SystemFont> {
    let mut fonts: Vec<SystemFont> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
        paths.sort();
        for path in paths {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if ext != "ttf" && ext != "otf" {
                continue;
            }
            let Ok(data) = std::fs::read(&path) else {
                continue;
            };
            let Some((family, subfamily)) = read_font_names(&data) else {
                continue;
            };
            let family_id = partial_id(&family);
            let typeface_id = partial_id(&subfamily);
            let id = format!("{family_id}|{typeface_id}");
            if seen.insert(id.clone()) {
                fonts.push(SystemFont {
                    id,
                    family_id,
                    family_name: family,
                    typeface_id,
                    typeface_name: subfamily,
                    path: path.to_string_lossy().into_owned(),
                });
            }
        }
    }
    fonts
}

/// Carpetas de fuentes del sistema y del usuario.
fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(target_os = "windows") {
        let windir = std::env::var_os("WINDIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
        dirs.push(windir.join("Fonts"));
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(Path::new(&local).join(r"Microsoft\Windows\Fonts"));
        }
    } else if cfg!(target_os = "macos") {
        dirs.extend(["/System/Library/Fonts", "/Library/Fonts"].map(PathBuf::from));
    } else {
        dirs.extend(["/usr/share/fonts/truetype", "/usr/local/share/fonts"].map(PathBuf::from));
    }
    dirs
}

static FONTS: OnceLock<Vec<SystemFont>> = OnceLock::new();

/// Lista las fuentes instaladas (una vez) y las habilita para el visor.
#[tauri::command]
pub async fn system_fonts<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<SystemFont>, String> {
    use tauri::Manager;
    let fonts = match FONTS.get() {
        Some(fonts) => fonts.clone(),
        None => {
            let scanned = tauri::async_runtime::spawn_blocking(|| scan_fonts(&font_dirs()))
                .await
                .map_err(|e| e.to_string())?;
            FONTS.get_or_init(|| scanned).clone()
        }
    };
    let scope = app.asset_protocol_scope();
    for font in &fonts {
        let _ = scope.allow_file(&font.path);
    }
    Ok(fonts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identificadores_como_la_referencia() {
        assert_eq!(partial_id("Impact"), "impact");
        assert_eq!(partial_id("Arial  Black"), "arial-black");
        assert_eq!(partial_id("Bold Italic"), "bold-italic");
    }

    #[test]
    fn lee_la_familia_y_la_subfamilia_de_las_fuentes_del_sistema() {
        let fonts = scan_fonts(&font_dirs());
        if cfg!(target_os = "windows") {
            let impact = fonts
                .iter()
                .find(|f| f.id == "impact|regular")
                .expect("Windows trae Impact");
            assert!(impact.path.to_lowercase().ends_with("impact.ttf"));
            assert_eq!(impact.family_name, "Impact");
        }
        let ids: std::collections::HashSet<_> = fonts.iter().map(|f| &f.id).collect();
        assert_eq!(ids.len(), fonts.len());
    }
}
