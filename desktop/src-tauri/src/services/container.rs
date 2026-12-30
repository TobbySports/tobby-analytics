//! Contenedor de Tobby (`.tobbycontainer`): un TAR sin comprimir con
//! `container.json` y los archivos (videos recortados, imágenes, datos) en la
//! raíz, como lo arma la referencia al «Exportar como contenedor».
use serde::Deserialize;
use std::fs::File;
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

/// Nombre del JSON dentro del contenedor (igual que en la referencia).
pub const CONTAINER_FILE_NAME: &str = "container.json";

#[derive(Deserialize)]
pub struct ContainerFile {
    /// Ruta en disco.
    pub path: String,
    /// Nombre dentro del contenedor (sin carpetas).
    pub name: String,
}

/// Nombres más largos que esto se rechazan (también al leer, para no reservar memoria sin tope).
const MAX_NAME_BYTES: usize = 1024;
/// Nombre de la entrada GNU que lleva un nombre largo (más de 100 bytes) para la siguiente.
const GNU_LONG_NAME: &str = "././@LongLink";

/// Número en un campo de la cabecera: en octal si cabe (como ustar) y, si no, en base 256
/// (extensión de GNU tar, la que usan tar, 7-Zip y libarchive). Un recorte de un partido entero
/// puede pasar de 8 GiB, que en octal ya no cabe en los 12 bytes del tamaño: antes eso era un
/// pánico que, además, dejaba el `.parcial` de varios GB en el disco.
fn numeric_field(field: &mut [u8], value: u64) {
    let digits = field.len() - 1;
    if value < 1_u64.checked_shl(3 * digits as u32).unwrap_or(u64::MAX) {
        let text = format!("{:0width$o}\0", value, width = digits);
        field.copy_from_slice(text.as_bytes());
    } else {
        field.fill(0);
        field[0] = 0x80;
        let bytes = value.to_be_bytes();
        let start = field.len() - bytes.len();
        field[start..].copy_from_slice(&bytes);
    }
}

/// Lee un campo numérico en octal o en base 256.
fn read_numeric_field(field: &[u8]) -> Option<u64> {
    if field.first().is_some_and(|b| b & 0x80 != 0) {
        let mut value = u64::from(field[0] & 0x7f);
        for &byte in &field[1..] {
            value = value.checked_mul(256)?.checked_add(u64::from(byte))?;
        }
        return Some(value);
    }
    let text = String::from_utf8_lossy(field)
        .trim_matches(|c: char| c == '\0' || c == ' ')
        .to_string();
    if text.is_empty() {
        return Some(0);
    }
    u64::from_str_radix(&text, 8).ok()
}

/// Corta un nombre a `max` bytes sin partir un carácter.
fn truncate_bytes(name: &str, max: usize) -> &str {
    let mut end = name.len().min(max);
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    &name[..end]
}

/// Cabecera ustar de 512 bytes (`kind` `0` = archivo normal, `L` = nombre largo de GNU).
fn raw_header(name: &str, size: u64, mtime: u64, kind: u8) -> [u8; 512] {
    let bytes = truncate_bytes(name, 100).as_bytes();
    let mut block = [0_u8; 512];
    block[..bytes.len()].copy_from_slice(bytes);
    numeric_field(&mut block[100..108], 0o644);
    numeric_field(&mut block[108..116], 0);
    numeric_field(&mut block[116..124], 0);
    numeric_field(&mut block[124..136], size);
    numeric_field(&mut block[136..148], mtime);
    block[156] = kind;
    block[257..263].copy_from_slice(b"ustar\0");
    block[263..265].copy_from_slice(b"00");
    // La suma se calcula con el campo de la suma lleno de espacios.
    block[148..156].copy_from_slice(b"        ");
    let sum: u32 = block.iter().map(|&b| u32::from(b)).sum();
    let text = format!("{sum:06o}\0 ");
    block[148..156].copy_from_slice(text.as_bytes());
    block
}

/// Cabecera de un archivo. Un nombre de más de 100 bytes (un clip con un nombre largo) va antes
/// en una entrada de nombre largo de GNU; antes hacía fallar el contenedor entero.
fn header(name: &str, size: u64, mtime: u64) -> io::Result<Vec<u8>> {
    let bytes = name.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_NAME_BYTES || name.contains(['/', '\\']) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("nombre no válido en el contenedor: '{name}'"),
        ));
    }
    let mut out = Vec::with_capacity(512);
    if bytes.len() > 100 {
        let long = bytes.len() as u64 + 1;
        out.extend_from_slice(&raw_header(GNU_LONG_NAME, long, mtime, b'L'));
        out.extend_from_slice(bytes);
        out.push(0);
        let padding = (512 - (long % 512)) % 512;
        out.extend(std::iter::repeat_n(0_u8, padding as usize));
    }
    out.extend_from_slice(&raw_header(name, size, mtime, b'0'));
    Ok(out)
}

fn append(
    out: &mut impl Write,
    name: &str,
    mut data: impl Read,
    size: u64,
    mtime: u64,
) -> io::Result<()> {
    out.write_all(&header(name, size, mtime)?)?;
    let copied = io::copy(&mut data.by_ref().take(size), out)?;
    if copied != size {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            format!("'{name}' cambió mientras se guardaba"),
        ));
    }
    let padding = (512 - (size % 512)) % 512;
    out.write_all(&vec![0_u8; padding as usize])
}

/// Escribe el contenedor: primero los archivos y al final `container.json`
/// (el mismo orden que la referencia). Se escribe a un temporal y se renombra,
/// para no dejar un contenedor a medias.
pub fn write_container(output: &Path, json: &str, files: &[ContainerFile]) -> Result<(), String> {
    let temporary = PathBuf::from(format!("{}.parcial", output.display()));
    let result = (|| -> io::Result<()> {
        let mtime = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let mut out = BufWriter::new(File::create(&temporary)?);
        for file in files {
            let source = File::open(&file.path)?;
            let size = source.metadata()?.len();
            append(&mut out, &file.name, source, size, mtime)?;
        }
        append(
            &mut out,
            CONTAINER_FILE_NAME,
            json.as_bytes(),
            json.len() as u64,
            mtime,
        )?;
        // Fin del TAR: dos bloques vacíos.
        out.write_all(&[0_u8; 1024])?;
        out.into_inner().map_err(|e| e.into_error())?.sync_all()
    })();
    if let Err(error) = result {
        let _ = std::fs::remove_file(&temporary);
        return Err(format!("no se pudo guardar el contenedor: {error}"));
    }
    // Nunca reemplazar un contenedor existente (dos exportaciones a la misma ruta).
    if output.exists() {
        let _ = std::fs::remove_file(&temporary);
        return Err(format!(
            "ya existe '{}'; elige otro nombre para no reemplazarlo",
            output.display()
        ));
    }
    std::fs::rename(&temporary, output).map_err(|e| {
        let _ = std::fs::remove_file(&temporary);
        format!("no se pudo guardar el contenedor: {e}")
    })
}

/// Guarda el contenedor y, si se pide, borra la carpeta temporal con los recortes.
#[tauri::command]
pub async fn write_container_file(
    output: String,
    json: String,
    files: Vec<ContainerFile>,
    cleanup_dir: Option<String>,
) -> Result<(), String> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let written = write_container(Path::new(&output), &json, &files);
        if let Some(dir) = cleanup_dir {
            let _ = std::fs::remove_dir_all(dir);
        }
        written
    })
    .await
    .map_err(|e| e.to_string())?;
    result
}

/// Carpeta temporal nueva para preparar un contenedor (o lo que se comparte).
#[tauri::command]
pub fn make_temp_dir(prefix: String) -> Result<String, String> {
    let safe: String = prefix
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(32)
        .collect();
    let mut random = [0_u8; 6];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut random);
    let suffix: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let dir = std::env::temp_dir().join(format!("tobby-{safe}-{suffix}"));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().replace('\\', "/"))
}

/// Carpetas del proyecto donde va cada tipo de archivo del contenedor (relativas a su raíz).
#[derive(Deserialize)]
pub struct ContainerDirs {
    pub videos: String,
    pub datas: String,
    pub images: String,
    pub xmls: String,
}

/// Lo que devuelve la importación: el `container.json` y los archivos de datos que
/// cambiaron de nombre por existir ya (nombre original → ruta nueva relativa al proyecto).
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportedContainer {
    pub json: String,
    pub renamed_datas: std::collections::HashMap<String, String>,
}

/// Nombre de archivo sin carpetas (como `sanitizeFilePath` + `basename` de la referencia):
/// un contenedor no puede escribir fuera de la carpeta que le toca.
fn safe_name(raw: &str) -> Option<String> {
    let name = raw.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if name.is_empty() || name == "." || name == ".." || name.contains(':') {
        None
    } else {
        Some(name.to_string())
    }
}

/// Extrae los archivos normales de un TAR a `dest` (sin carpetas). Devuelve sus nombres.
fn extract_tar(input: &Path, dest: &Path) -> io::Result<Vec<String>> {
    let mut reader = io::BufReader::new(File::open(input)?);
    let mut names = Vec::new();
    let mut block = [0_u8; 512];
    // Nombre largo de GNU para la entrada que sigue.
    let mut long_name: Option<String> = None;
    loop {
        match reader.read_exact(&mut block) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e),
        }
        if block.iter().all(|&b| b == 0) {
            break;
        }
        let header_name = String::from_utf8_lossy(
            &block[..100]
                .iter()
                .take_while(|&&b| b != 0)
                .copied()
                .collect::<Vec<u8>>(),
        )
        .into_owned();
        let size = read_numeric_field(&block[124..136]).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "tamaño no válido en el contenedor",
            )
        })?;
        let padded = size.div_ceil(512) * 512;
        if block[156] == b'L' {
            if size as usize > MAX_NAME_BYTES + 1 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "nombre demasiado largo en el contenedor",
                ));
            }
            let mut data = vec![0_u8; padded as usize];
            reader.read_exact(&mut data)?;
            data.truncate(size as usize);
            let end = data.iter().position(|&b| b == 0).unwrap_or(data.len());
            long_name = Some(String::from_utf8_lossy(&data[..end]).into_owned());
            continue;
        }
        let raw_name = long_name.take().unwrap_or(header_name);
        let regular = block[156] == b'0' || block[156] == 0;
        match (regular, safe_name(&raw_name)) {
            (true, Some(name)) => {
                let mut out = BufWriter::new(File::create(dest.join(&name))?);
                let copied = io::copy(&mut reader.by_ref().take(size), &mut out)?;
                if copied != size {
                    return Err(io::Error::new(
                        io::ErrorKind::UnexpectedEof,
                        "el contenedor está incompleto",
                    ));
                }
                out.flush()?;
                io::copy(&mut reader.by_ref().take(padded - size), &mut io::sink())?;
                names.push(name);
            }
            // Carpetas, enlaces y nombres no válidos se saltan.
            _ => {
                io::copy(&mut reader.by_ref().take(padded), &mut io::sink())?;
            }
        }
    }
    Ok(names)
}

/// Mueve un archivo; si no se puede renombrar (otro disco), lo copia y borra el original.
fn move_file(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if std::fs::rename(from, to).is_err() {
        std::fs::copy(from, to)?;
        std::fs::remove_file(from)?;
    }
    Ok(())
}

/// Nombres de una lista del manifiesto: cadenas o, en `xmls`, objetos con `filePath`.
fn manifest_names(manifest: &serde_json::Value, key: &str) -> Vec<String> {
    manifest
        .get(key)
        .and_then(|v| v.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    item.as_str()
                        .or_else(|| item.get("filePath").and_then(|p| p.as_str()))
                })
                .filter_map(safe_name)
                .collect()
        })
        .unwrap_or_default()
}

/// El JSON se carga entero en memoria: uno mayor no es de un contenedor de Tobby.
const MAX_MANIFEST_BYTES: u64 = 256 * 1024 * 1024;
/// Lo que se deja libre: con el disco lleno tampoco se puede guardar el proyecto.
const SPARE_BYTES: u64 = 500 * 1024 * 1024;

fn enough_space(size: u64, free: Option<u64>) -> Result<(), String> {
    match free {
        Some(free) if free < size.saturating_add(SPARE_BYTES) => Err(format!(
            "no hay espacio en el disco del proyecto: el contenedor ocupa {} MB y quedan {} MB libres",
            size >> 20,
            free >> 20
        )),
        _ => Ok(()),
    }
}

/// Importa un `.tobbycontainer` al proyecto, con las reglas de la referencia: vídeos, imágenes
/// y XML se mueven a su carpeta y no reemplazan uno que ya exista con ese nombre; los archivos
/// de datos no se comparten, así que uno repetido entra con nombre nuevo.
pub fn import_container(
    input: &Path,
    workspace: &Path,
    dirs: &ContainerDirs,
) -> Result<ImportedContainer, String> {
    if !workspace.is_dir() {
        return Err("la carpeta del proyecto no existe".into());
    }
    // Un TAR no comprime: lo que ocupe extraido es, como mucho, lo que pesa.
    let size = std::fs::metadata(input).map_err(|e| e.to_string())?.len();
    enough_space(size, super::live_recorder::disk_free_bytes(workspace))?;
    let mut random = [0_u8; 6];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut random);
    let suffix: String = random.iter().map(|b| format!("{b:02x}")).collect();
    // Dentro del proyecto (mismo disco): mover cada archivo a su carpeta es un
    // renombrado. En %TEMP% (disco C:) con el proyecto en otro disco, cada video
    // se escribia dos veces y hacia falta espacio libre en C: para todo el contenedor.
    let tmp = workspace.join(format!(".tobby-importar-{suffix}"));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let result = (|| -> Result<ImportedContainer, String> {
        extract_tar(input, &tmp).map_err(|e| format!("no se pudo leer el contenedor: {e}"))?;
        let manifest = tmp.join(CONTAINER_FILE_NAME);
        let missing = |_| format!("el archivo no es un contenedor: falta {CONTAINER_FILE_NAME}");
        if std::fs::metadata(&manifest).map_err(missing)?.len() > MAX_MANIFEST_BYTES {
            return Err(format!("{CONTAINER_FILE_NAME} es demasiado grande"));
        }
        let json = std::fs::read_to_string(&manifest).map_err(missing)?;
        let manifest: serde_json::Value = serde_json::from_str(&json)
            .map_err(|e| format!("{CONTAINER_FILE_NAME} no es válido: {e}"))?;
        let mut renamed_datas = std::collections::HashMap::new();
        for (key, dir, unique) in [
            ("videos", &dirs.videos, false),
            ("datas", &dirs.datas, true),
            ("images", &dirs.images, false),
            ("xmls", &dirs.xmls, false),
        ] {
            for name in manifest_names(&manifest, key) {
                let source = tmp.join(&name);
                if !source.is_file() {
                    continue;
                }
                let mut target = workspace.join(dir).join(&name);
                if target.exists() {
                    if !unique {
                        continue;
                    }
                    let path = Path::new(&name);
                    let stem = path
                        .file_stem()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let extension = path
                        .extension()
                        .map(|e| format!(".{}", e.to_string_lossy()))
                        .unwrap_or_default();
                    let mut fresh = String::new();
                    while target.exists() {
                        let mut bytes = [0_u8; 6];
                        rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut bytes);
                        fresh = format!(
                            "{stem}_{}{extension}",
                            bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
                        );
                        target = workspace.join(dir).join(&fresh);
                    }
                    renamed_datas.insert(name.clone(), format!("{dir}/{fresh}"));
                }
                move_file(&source, &target)
                    .map_err(|e| format!("no se pudo copiar '{name}' al proyecto: {e}"))?;
            }
        }
        Ok(ImportedContainer {
            json,
            renamed_datas,
        })
    })();
    let _ = std::fs::remove_dir_all(&tmp);
    result
}

#[tauri::command]
pub async fn import_container_file(
    input: String,
    workspace_folder: String,
    dirs: ContainerDirs,
) -> Result<ImportedContainer, String> {
    tauri::async_runtime::spawn_blocking(move || {
        import_container(Path::new(&input), Path::new(&workspace_folder), &dirs)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod import_tests {
    use super::*;

    fn dirs() -> ContainerDirs {
        ContainerDirs {
            videos: "videos".into(),
            datas: "files".into(),
            images: "images".into(),
            xmls: "xmls".into(),
        }
    }

    /// Contenedor de prueba con un vídeo, un archivo de datos y su `container.json`.
    fn sample(dir: &Path, name: &str) -> PathBuf {
        let video = dir.join("origen.mp4");
        let data = dir.join("origen.bin");
        std::fs::write(&video, vec![7_u8; 1300]).unwrap();
        std::fs::write(&data, vec![9_u8; 40]).unwrap();
        let output = dir.join(name);
        let json = r#"{"version":"0.1.0","elements":[],"videos":["gol.mp4"],"datas":["pista.bin"],"images":[],"xmls":[]}"#;
        write_container(
            &output,
            json,
            &[
                ContainerFile {
                    path: video.to_string_lossy().into(),
                    name: "gol.mp4".into(),
                },
                ContainerFile {
                    path: data.to_string_lossy().into(),
                    name: "pista.bin".into(),
                },
            ],
        )
        .unwrap();
        output
    }

    #[test]
    fn importa_lo_que_exporta_y_deja_cada_archivo_en_su_carpeta() {
        let dir = crate::state::test_support::temp_dir();
        let workspace = dir.join("proyecto");
        std::fs::create_dir_all(&workspace).unwrap();
        let imported =
            import_container(&sample(&dir, "Gol.tobbycontainer"), &workspace, &dirs()).unwrap();
        assert!(imported.json.contains("\"videos\":[\"gol.mp4\"]"));
        assert!(imported.renamed_datas.is_empty());
        assert_eq!(
            std::fs::read(workspace.join("videos/gol.mp4")).unwrap(),
            vec![7_u8; 1300]
        );
        assert_eq!(
            std::fs::read(workspace.join("files/pista.bin")).unwrap(),
            vec![9_u8; 40]
        );
        assert!(!workspace.join("container.json").exists());
    }

    #[test]
    fn un_vídeo_que_ya_existe_no_se_reemplaza_y_un_dato_repetido_entra_con_nombre_nuevo() {
        let dir = crate::state::test_support::temp_dir();
        let workspace = dir.join("proyecto");
        std::fs::create_dir_all(workspace.join("videos")).unwrap();
        std::fs::create_dir_all(workspace.join("files")).unwrap();
        std::fs::write(workspace.join("videos/gol.mp4"), b"el de antes").unwrap();
        std::fs::write(workspace.join("files/pista.bin"), b"otro import").unwrap();
        let imported =
            import_container(&sample(&dir, "Gol.tobbycontainer"), &workspace, &dirs()).unwrap();
        assert_eq!(
            std::fs::read(workspace.join("videos/gol.mp4")).unwrap(),
            b"el de antes"
        );
        assert_eq!(
            std::fs::read(workspace.join("files/pista.bin")).unwrap(),
            b"otro import"
        );
        let fresh = imported
            .renamed_datas
            .get("pista.bin")
            .expect("el dato repetido debe cambiar de nombre");
        assert!(
            fresh.starts_with("files/pista_") && fresh.ends_with(".bin"),
            "{fresh}"
        );
        assert_eq!(
            std::fs::read(workspace.join(fresh)).unwrap(),
            vec![9_u8; 40]
        );
    }

    #[test]
    fn un_nombre_con_carpetas_no_escribe_fuera_de_su_sitio() {
        assert_eq!(safe_name("../../fuera.mp4").as_deref(), Some("fuera.mp4"));
        assert_eq!(safe_name("videos\\gol.mp4").as_deref(), Some("gol.mp4"));
        assert_eq!(safe_name(".."), None);
        assert_eq!(safe_name("C:"), None);
        assert_eq!(safe_name(""), None);
    }

    #[test]
    fn un_archivo_que_no_es_contenedor_se_rechaza_sin_dejar_restos() {
        let dir = crate::state::test_support::temp_dir();
        let workspace = dir.join("proyecto");
        std::fs::create_dir_all(&workspace).unwrap();
        let fake = dir.join("falso.tobbycontainer");
        std::fs::write(&fake, b"esto no es un tar").unwrap();
        let error = import_container(&fake, &workspace, &dirs()).unwrap_err();
        assert!(
            error.contains("no es un contenedor") || error.contains("no se pudo leer"),
            "{error}"
        );
        assert_eq!(std::fs::read_dir(&workspace).unwrap().count(), 0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_importa_si_no_cabe_en_el_disco() {
        let gb = 1024 * 1024 * 1024;
        assert!(enough_space(gb, Some(2 * gb)).is_ok());
        assert!(enough_space(gb, None).is_ok());
        assert!(enough_space(gb, Some(gb + 1)).unwrap_err().contains("espacio"));
        assert!(enough_space(u64::MAX, Some(gb)).is_err());
    }

    /// Lee un TAR ustar: nombre y contenido de cada archivo.
    fn read_tar(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
        let mut entries = Vec::new();
        let mut at = 0;
        while at + 512 <= bytes.len() && bytes[at..at + 512].iter().any(|&b| b != 0) {
            let block = &bytes[at..at + 512];
            let name = String::from_utf8(
                block[..100]
                    .iter()
                    .take_while(|&&b| b != 0)
                    .copied()
                    .collect(),
            )
            .unwrap();
            let size_text = String::from_utf8(block[124..135].to_vec()).unwrap();
            let size = u64::from_str_radix(size_text.trim_end_matches('\0'), 8).unwrap() as usize;
            // Suma de control como la calcula `tar`.
            let mut check = block.to_vec();
            check[148..156].copy_from_slice(b"        ");
            let sum: u32 = check.iter().map(|&b| u32::from(b)).sum();
            let stored = u32::from_str_radix(
                String::from_utf8(block[148..154].to_vec()).unwrap().trim(),
                8,
            )
            .unwrap();
            assert_eq!(sum, stored, "suma de control de {name}");
            assert_eq!(&block[257..262], b"ustar");
            entries.push((name, bytes[at + 512..at + 512 + size].to_vec()));
            at += 512 + size.div_ceil(512) * 512;
        }
        assert!(
            bytes[at..].iter().all(|&b| b == 0) && bytes.len() - at >= 1024,
            "faltan los bloques finales"
        );
        entries
    }

    #[test]
    fn un_archivo_de_mas_de_8_gib_lleva_su_tamano_en_base_256_sin_panico() {
        // 8 GiB exactos ya no caben en 11 dígitos octales.
        for size in [
            0_u64,
            1300,
            0o77777777777,
            8 * 1024 * 1024 * 1024,
            30 * 1024 * 1024 * 1024,
        ] {
            let block = raw_header("partido.mp4", size, 0, b'0');
            assert_eq!(read_numeric_field(&block[124..136]), Some(size), "{size}");
            if size >= 8 * 1024 * 1024 * 1024 {
                assert_eq!(block[124], 0x80, "base 256 de GNU");
            }
        }
        assert!(header("partido.mp4", 12 * 1024 * 1024 * 1024, 0).is_ok());
    }

    #[test]
    fn un_nombre_largo_va_en_una_entrada_de_nombre_largo_y_se_lee_igual() {
        let dir = crate::state::test_support::temp_dir();
        let video = dir.join("clip.mp4");
        std::fs::write(&video, vec![5_u8; 700]).unwrap();
        let long = format!(
            "{} - Contragolpe por la banda derecha tras recuperación.mp4",
            "Á".repeat(60)
        );
        assert!(long.len() > 100);
        let output = dir.join("Largo.tobbycontainer");
        write_container(
            &output,
            r#"{"version":"0.1.0","elements":[]}"#,
            &[ContainerFile {
                path: video.to_string_lossy().into(),
                name: long.clone(),
            }],
        )
        .unwrap();
        let out = dir.join("extraido");
        std::fs::create_dir_all(&out).unwrap();
        let names = extract_tar(&output, &out).unwrap();
        assert_eq!(names, [long.clone(), CONTAINER_FILE_NAME.to_string()]);
        assert_eq!(std::fs::read(out.join(&long)).unwrap(), vec![5_u8; 700]);
        // El `tar` del sistema (bsdtar en Windows) también entiende el nombre largo.
        if let Ok(listed) = std::process::Command::new("tar")
            .arg("-tf")
            .arg(&output)
            .output()
        {
            if listed.status.success() {
                // La consola de Windows no imprime los acentos en UTF-8: se comprueba que el
                // nombre salga entero (no cortado en 100 bytes) por su parte sin acentos.
                let text = String::from_utf8_lossy(&listed.stdout);
                assert!(
                    text.lines().any(|line| line == long
                        || (line.len() > 100
                            && line.contains("Contragolpe por la banda derecha")
                            && line.ends_with(".mp4"))),
                    "{text}"
                );
            }
        }
    }

    #[test]
    fn no_reemplaza_un_contenedor_que_ya_existe() {
        let dir = crate::state::test_support::temp_dir();
        let output = dir.join("Gol.tobbycontainer");
        std::fs::write(&output, b"primero").unwrap();
        let error = write_container(&output, "{}", &[]).unwrap_err();
        assert!(error.contains("ya existe"), "{error}");
        assert_eq!(std::fs::read(&output).unwrap(), b"primero");
        assert!(!Path::new(&format!("{}.parcial", output.display())).exists());
    }

    #[test]
    fn guarda_archivos_y_container_json_como_la_referencia() {
        let dir = crate::state::test_support::temp_dir();
        let video = dir.join("partido-1.mp4");
        std::fs::write(&video, vec![7_u8; 1300]).unwrap();
        let output = dir.join("Gol.tobbycontainer");
        let json = r#"{"version":"0.1.0","elements":[]}"#;
        write_container(
            &output,
            json,
            &[ContainerFile {
                path: video.to_string_lossy().into(),
                name: "partido-1.mp4".into(),
            }],
        )
        .unwrap();
        let entries = read_tar(&std::fs::read(&output).unwrap());
        assert_eq!(
            entries.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(),
            ["partido-1.mp4", "container.json"]
        );
        assert_eq!(entries[0].1, vec![7_u8; 1300]);
        assert_eq!(entries[1].1, json.as_bytes());
        assert!(!Path::new(&format!("{}.parcial", output.display())).exists());
    }

    #[test]
    fn rechaza_nombres_con_carpetas_y_no_deja_archivos_a_medias() {
        let dir = crate::state::test_support::temp_dir();
        let output = dir.join("malo.tobbycontainer");
        let file = dir.join("a.mp4");
        std::fs::write(&file, b"x").unwrap();
        let error = write_container(
            &output,
            "{}",
            &[ContainerFile {
                path: file.to_string_lossy().into(),
                name: "videos/a.mp4".into(),
            }],
        )
        .unwrap_err();
        assert!(error.contains("nombre no válido"));
        assert!(!output.exists());
        assert!(!Path::new(&format!("{}.parcial", output.display())).exists());
    }
}
