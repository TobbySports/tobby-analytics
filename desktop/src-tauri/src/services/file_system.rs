// Operaciones de archivos que Metrica hace con `fs-extra` desde los services
// (Electron tiene Node en el renderer; Tauri no, asi que pasan por Rust).
use super::network_paths;
use crate::state::err;
use base64::Engine;
use core_db::workspace::replace_file;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use tauri::Manager;

/// Metrica: `Fs.pathExists(path)`.
#[tauri::command(async)]
pub fn path_exists<R: tauri::Runtime>(app: tauri::AppHandle<R>, path: String) -> bool {
    network_paths::check(&app, &path).is_ok() && PathBuf::from(path).exists()
}

/// Metrica: `Fs.remove(path)` -- borra archivo o carpeta (recursivo); si no
/// existe no hace nada.
// Fuera del hilo de la ventana: puede tardar (disco lento, archivos grandes).
#[tauri::command(async)]
pub fn remove_path(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if path.is_dir() {
        std::fs::remove_dir_all(&path).map_err(err)
    } else if path.exists() {
        std::fs::remove_file(&path).map_err(err)
    } else {
        Ok(())
    }
}

/// Metrica: `Fs.ensureDir(path)`.
#[tauri::command(async)]
pub fn ensure_dir(path: String) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(err)
}

/// Tope de lo que se lee de un archivo de texto (plantillas, exportaciones, calibracion
/// y tracking). Con 64 MB no cargaban la calibracion ni el tracking de un partido
/// completo; la solucion de fondo es un formato binario (ver docs/optimizacion-rendimiento).
const MAX_TEXT_FILE: u64 = 384 * 1024 * 1024;
const MAX_PRESET_ASSET: u64 = 24 * 1024 * 1024;

/// Metrica: `Fs.writeFile(path, data, 'utf8')`. Escribe en un temporal y lo renombra:
/// si algo falla, no queda un archivo a medias donde ya habia uno.
#[tauri::command(async)]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent).map_err(err)?;
    }
    // Dos a la vez sobre el mismo archivo compartirian el temporal.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner);
    replace_file(&path, |out| out.write_all(content.as_bytes())).map_err(err)
}

/// Metrica: `Fs.readFile(path, 'utf8')`. Quita la marca BOM si la hay.
// Fuera del hilo de la ventana: puede tardar (disco lento, archivos grandes).
#[tauri::command(async)]
pub fn read_text_file(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);
    let size = std::fs::metadata(&path).map_err(err)?.len();
    if size > MAX_TEXT_FILE {
        return Err(format!(
            "El archivo pesa {} MB; el máximo es {} MB",
            size / 1024 / 1024,
            MAX_TEXT_FILE / 1024 / 1024
        ));
    }
    let text = std::fs::read_to_string(&path).map_err(err)?;
    Ok(text.trim_start_matches('\u{feff}').to_owned())
}

/// Lee una imagen para incrustarla en `.tbbpreset`. El límite evita que un vídeo
/// elegido por error termine convertido en un JSON gigantesco.
// Fuera del hilo de la ventana: puede tardar (disco lento, archivos grandes).
#[tauri::command(async)]
pub fn read_binary_file_base64<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<String, String> {
    network_paths::check(&app, &path)?;
    let path = PathBuf::from(path);
    let size = std::fs::metadata(&path).map_err(err)?.len();
    if size > MAX_PRESET_ASSET {
        return Err(format!("La imagen '{}' pesa más de 24 MB", path.display()));
    }
    let bytes = std::fs::read(&path).map_err(err)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

fn safe_asset_extension(name: &str) -> String {
    Path::new(name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("bin")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(10)
        .collect::<String>()
        .to_ascii_lowercase()
}

fn write_preset_asset_in(
    directory: &Path,
    name: &str,
    content_base64: &str,
) -> Result<PathBuf, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(content_base64)
        .map_err(|_| "La imagen incrustada no es válida".to_owned())?;
    if bytes.len() as u64 > MAX_PRESET_ASSET {
        return Err("La imagen incrustada pesa más de 24 MB".to_owned());
    }
    std::fs::create_dir_all(directory).map_err(err)?;
    // Nombre estable por contenido: importar el mismo archivo dos veces no duplica imágenes.
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut hasher);
    let extension = safe_asset_extension(name);
    let path = directory.join(format!(
        "{:016x}.{}",
        hasher.finish(),
        if extension.is_empty() {
            "bin"
        } else {
            &extension
        }
    ));
    if !path.exists() {
        let mut temporary = path.clone().into_os_string();
        temporary.push(".tmp-write");
        let temporary = PathBuf::from(temporary);
        std::fs::write(&temporary, bytes).map_err(err)?;
        std::fs::rename(&temporary, &path).map_err(|error| {
            let _ = std::fs::remove_file(&temporary);
            err(error)
        })?;
    }
    Ok(path)
}

/// Extrae una imagen importada a una carpeta administrada por Tobby y devuelve
/// la ruta que deben guardar las opciones del preset.
#[tauri::command(async)]
pub fn write_preset_asset(
    app: tauri::AppHandle,
    name: String,
    content_base64: String,
) -> Result<String, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(err)?
        .join("preset-assets");
    write_preset_asset_in(&directory, &name, &content_base64)
        .map(|path| path.to_string_lossy().into_owned())
}

/// Copia un archivo creando las carpetas del destino. `false` si el origen no existe.
pub fn copy_file_inner(from: &Path, to: &Path) -> Result<bool, String> {
    if !from.is_file() {
        return Ok(false);
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(err)?;
    }
    std::fs::copy(from, to).map_err(err)?;
    Ok(true)
}

/// Metrica: `copyFile` (shared/utils/file.utils.ts).
// Fuera del hilo de la ventana: puede tardar (disco lento, archivos grandes).
#[tauri::command(async)]
pub fn copy_file(from: String, to: String) -> Result<bool, String> {
    copy_file_inner(Path::new(&from), Path::new(&to))
}

/// Metrica: `Fs.move(from, to)` -- mueve archivo o carpeta (aunque sea a otra unidad).
// Fuera del hilo de la ventana: puede tardar (disco lento, archivos grandes).
#[tauri::command(async)]
pub fn move_path(from: String, to: String) -> Result<(), String> {
    let (from, to) = (PathBuf::from(from), PathBuf::from(to));
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(err)?;
    }
    if std::fs::rename(&from, &to).is_ok() {
        return Ok(());
    }
    // rename falla entre unidades: copiar y borrar.
    if from.is_dir() {
        copy_dir(&from, &to).map_err(err)?;
        std::fs::remove_dir_all(&from).map_err(err)
    } else {
        std::fs::copy(&from, &to).map_err(err)?;
        std::fs::remove_file(&from).map_err(err)
    }
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Metrica: `window.os.invoke.openFolder` -- abre la carpeta en el explorador del sistema.
#[tauri::command]
pub fn open_folder(path: String) -> Result<(), String> {
    let program = if cfg!(target_os = "windows") {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program)
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(err)
}

/// Argumentos para mostrar un archivo marcado en el explorador del sistema.
pub fn reveal_command(path: &std::path::Path) -> (&'static str, Vec<std::ffi::OsString>) {
    if cfg!(target_os = "windows") {
        // `explorer /select,"<ruta>"` abre la carpeta con el archivo seleccionado.
        // Explorer sólo entiende barras invertidas (con `/` abre otra carpeta) y
        // la ruta va entre comillas después de la coma (va como argumento crudo).
        let windows_path = path.to_string_lossy().replace('/', "\\");
        (
            "explorer",
            vec![format!("/select,\"{windows_path}\"").into()],
        )
    } else if cfg!(target_os = "macos") {
        ("open", vec!["-R".into(), path.as_os_str().to_owned()])
    } else {
        // En Linux no hay una forma común de marcar el archivo: se abre su carpeta.
        (
            "xdg-open",
            vec![path.parent().unwrap_or(path).as_os_str().to_owned()],
        )
    }
}

/// Muestra el archivo seleccionado dentro de su carpeta (como "Mostrar en carpeta" del organizador).
#[tauri::command]
pub fn reveal_in_folder(path: String) -> Result<(), String> {
    let file = std::path::PathBuf::from(&path);
    if !file.exists() {
        return Err(format!("no existe '{path}'"));
    }
    let (program, args) = reveal_command(&file);
    let mut command = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        for arg in &args {
            command.raw_arg(arg);
        }
    }
    #[cfg(not(windows))]
    command.args(&args);
    command.spawn().map(|_| ()).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::test_support;

    #[test]
    fn escribe_y_lee_texto_creando_carpetas_sin_dejar_temporales() {
        let dir = test_support::temp_dir();
        let file = dir.join("a").join("b").join("plantilla.coding");
        write_text_file(
            file.to_string_lossy().into_owned(),
            "{\"codes\":[\"Tiro ñ\"]}".into(),
        )
        .unwrap();
        assert_eq!(
            read_text_file(file.to_string_lossy().into_owned()).unwrap(),
            "{\"codes\":[\"Tiro ñ\"]}"
        );
        // Sobrescribe, y no queda el temporal.
        write_text_file(file.to_string_lossy().into_owned(), "nuevo".into()).unwrap();
        assert_eq!(
            read_text_file(file.to_string_lossy().into_owned()).unwrap(),
            "nuevo"
        );
        assert!(!file.with_file_name("plantilla.coding.tmp-write").exists());
    }

    #[test]
    fn leer_texto_quita_el_bom_y_falla_si_no_existe() {
        let file = test_support::temp_dir().join("bom.xml");
        std::fs::write(&file, "\u{feff}<file/>").unwrap();
        assert_eq!(
            read_text_file(file.to_string_lossy().into_owned()).unwrap(),
            "<file/>"
        );
        assert!(read_text_file(
            file.with_file_name("no-existe.xml")
                .to_string_lossy()
                .into_owned()
        )
        .is_err());
    }

    #[test]
    fn imagenes_de_preset_se_codifican_y_se_extraen_sin_duplicarse() {
        let dir = test_support::temp_dir();
        let original = dir.join("escudo.PNG");
        std::fs::write(&original, [0_u8, 1, 2, 250, 255]).unwrap();
        let encoded = read_binary_file_base64(
            test_support::app().handle().clone(),
            original.to_string_lossy().into_owned(),
        ).unwrap();
        let first = write_preset_asset_in(&dir.join("assets"), "escudo.PNG", &encoded).unwrap();
        let second = write_preset_asset_in(&dir.join("assets"), "otro.PNG", &encoded).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.extension().unwrap(), "png");
        assert_eq!(std::fs::read(first).unwrap(), [0_u8, 1, 2, 250, 255]);
        assert!(write_preset_asset_in(&dir, "x.png", "no-base64!").is_err());
    }

    #[test]
    fn mostrar_en_carpeta_marca_el_archivo() {
        let (program, args) = reveal_command(std::path::Path::new("C:/mis videos/partido.mp4"));
        if cfg!(target_os = "windows") {
            assert_eq!(program, "explorer");
            assert_eq!(
                args,
                vec![std::ffi::OsString::from(
                    r#"/select,"C:\mis videos\partido.mp4""#
                )]
            );
        }
        assert!(reveal_in_folder("C:/no/existe.mp4".into()).is_err());
    }

    #[test]
    fn path_exists_y_remove_path() {
        let app = test_support::app();
        let dir = test_support::temp_dir();
        let file = dir.join("hls").join("seg.ts");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "x").unwrap();

        let exists = |path: PathBuf| {
            path_exists(app.handle().clone(), path.to_string_lossy().into_owned())
        };
        assert!(exists(file.clone()));
        remove_path(dir.join("hls").to_string_lossy().into()).unwrap();
        assert!(!exists(dir.join("hls")));
        remove_path(dir.join("no-existe").to_string_lossy().into()).unwrap();

        std::fs::write(dir.join("a.txt"), "").unwrap();
        remove_path(dir.join("a.txt").to_string_lossy().into()).unwrap();
        assert!(!dir.join("a.txt").exists());
    }

    #[test]
    fn copiar_mover_y_crear_carpetas() {
        let dir = test_support::temp_dir();
        let s = |p: &Path| p.to_string_lossy().into_owned();
        std::fs::write(dir.join("a.trk"), "datos").unwrap();

        assert!(copy_file(s(&dir.join("a.trk")), s(&dir.join("files/sub/b.trk"))).unwrap());
        assert_eq!(
            std::fs::read_to_string(dir.join("files/sub/b.trk")).unwrap(),
            "datos"
        );
        assert!(!copy_file(s(&dir.join("no-existe")), s(&dir.join("x"))).unwrap());

        move_path(s(&dir.join("a.trk")), s(&dir.join("otro/c.trk"))).unwrap();
        assert!(!dir.join("a.trk").exists());
        assert!(dir.join("otro/c.trk").exists());

        move_path(s(&dir.join("files")), s(&dir.join("movida"))).unwrap();
        assert!(dir.join("movida/sub/b.trk").exists());

        ensure_dir(s(&dir.join("x/y/z"))).unwrap();
        assert!(dir.join("x/y/z").is_dir());
    }
}
