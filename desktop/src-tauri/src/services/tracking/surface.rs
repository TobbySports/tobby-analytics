//! Superficies (mapas de valores sobre la cancha), como Metrica.
//!
//! Se importan desde un JSON `{ fps, width, height, low, high, frames }` donde
//! `frames` tiene un arreglo de `width × height` valores por cuadro (fila por
//! fila, la fila 0 sobre la banda `y = 0` y la columna 0 sobre la línea de fondo
//! `x = 0`). Se pasan a los cuadros por segundo del video (interpolando entre
//! cuadros vecinos) y se guardan en un `.srf` con el mismo formato que Metrica.
//! Además de lo de Metrica, el JSON puede traer `startTime` (segundos del
//! video donde empieza el primer cuadro; 0 si no está): va al `fromFrame` del
//! `.srf`, que Metrica ya respeta al leer. Así un tramo del partido no necesita
//! cuadros vacíos desde el inicio del archivo.
//!
//!
//! ```text
//! "SRF_" | version i32 | nFrames i32 | fromFrame i32 | fps f32 | width i32 |
//! height i32 | limitLow f32 | limitHigh f32 | type i32 | dataInfoLength i32 |
//! dataInfo (dataInfoLength bytes) | valores f16 (nFrames × width × height)
//! ```
//!
//! Todo en little endian. Un valor `<= -100` (el `InvalidValue` de Metrica)
//! marca una celda sin dato; un cuadro sin ninguna celda válida no se dibuja.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;

pub const SURFACE_FOUR_CC: &[u8; 4] = b"SRF_";
pub const SURFACE_VERSION: i32 = 1;
/// Largo del encabezado sin `dataInfo`.
pub const SURFACE_HEADER_LEN: usize = 44;

#[derive(Debug, Deserialize)]
pub struct SurfaceJson {
    pub fps: f64,
    pub width: usize,
    pub height: usize,
    #[serde(default)]
    pub low: f32,
    #[serde(default)]
    pub high: f32,
    #[serde(default, rename = "startTime")]
    pub start_time: f64,
    pub frames: Vec<Vec<f32>>,
}

/// Lo que se guardó (lo usa la UI para mostrar el resultado).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceInfo {
    pub fps: f64,
    pub width: usize,
    pub height: usize,
    pub frames: usize,
    pub limit_low: f32,
    pub limit_high: f32,
    /// Segundos del video donde empieza el primer cuadro.
    pub start_time: f64,
}

/// Valida el JSON y lo deja como valores contiguos (cuadro tras cuadro).
pub fn parse_surface_json(text: &str) -> Result<(SurfaceInfo, Vec<f32>), String> {
    let json: SurfaceJson = serde_json::from_str(text).map_err(|e| format!("El archivo no es una superficie válida: {e}"))?;
    if !(json.fps > 0.0) || !json.fps.is_finite() {
        return Err("La superficie no indica sus cuadros por segundo (fps)".into());
    }
    if json.width == 0 || json.height == 0 {
        return Err("La superficie no indica el tamaño de su grilla (width y height)".into());
    }
    if !json.start_time.is_finite() || json.start_time < 0.0 {
        return Err("startTime tiene que ser cero o más segundos".into());
    }
    if json.frames.is_empty() {
        return Err("La superficie no tiene cuadros (frames)".into());
    }
    let grid = json.width * json.height;
    let mut data = Vec::with_capacity(grid * json.frames.len());
    for (i, frame) in json.frames.iter().enumerate() {
        if frame.len() != grid {
            return Err(format!("El cuadro {i} tiene {} valores y la grilla de {}×{} necesita {grid}", frame.len(), json.width, json.height));
        }
        data.extend(frame.iter().map(|v| if v.is_finite() { *v } else { INVALID_VALUE }));
    }
    let info = SurfaceInfo { fps: json.fps, width: json.width, height: json.height, frames: json.frames.len(), limit_low: json.low, limit_high: json.high, start_time: json.start_time };
    Ok((info, data))
}

/// Celda sin dato (como Metrica).
pub const INVALID_VALUE: f32 = -100.0;

/// Pasa los cuadros a otros cuadros por segundo con la misma duración,
/// interpolando cada celda entre los dos cuadros de origen más cercanos.
pub fn resample(info: &SurfaceInfo, data: &[f32], target_fps: f64) -> (SurfaceInfo, Vec<f32>) {
    if !(target_fps > 0.0) || (target_fps - info.fps).abs() < 1e-9 || info.frames < 2 {
        return (SurfaceInfo { fps: if target_fps > 0.0 { target_fps } else { info.fps }, ..info.clone() }, data.to_vec());
    }
    let grid = info.width * info.height;
    let duration = (info.frames - 1) as f64 / info.fps;
    let target_frames = (duration * target_fps + 1e-6).floor() as usize + 1;
    let mut out = vec![0.0f32; target_frames * grid];
    for i in 0..target_frames {
        let position = if duration > 0.0 { (i as f64 / target_fps) / duration * (info.frames - 1) as f64 } else { 0.0 };
        let low = (position.floor() as usize).min(info.frames - 1);
        let high = (low + 1).min(info.frames - 1);
        let t = (position - low as f64) as f32;
        let (a, b) = (&data[low * grid..(low + 1) * grid], &data[high * grid..(high + 1) * grid]);
        for (j, value) in out[i * grid..(i + 1) * grid].iter_mut().enumerate() {
            // Una celda sin dato en cualquiera de los dos cuadros queda sin dato.
            *value = if a[j] <= INVALID_VALUE || b[j] <= INVALID_VALUE { INVALID_VALUE } else { a[j] * (1.0 - t) + b[j] * t };
        }
    }
    (SurfaceInfo { fps: target_fps, frames: target_frames, ..info.clone() }, out)
}

/// f32 → f16 (IEEE 754 half), redondeando al par más cercano.
pub fn f32_to_f16(value: f32) -> u16 {
    let bits = value.to_bits();
    let sign = ((bits >> 16) & 0x8000) as u16;
    let exp = ((bits >> 23) & 0xff) as i32;
    let mantissa = bits & 0x7f_ffff;
    if exp == 0xff {
        // Infinito o NaN.
        return sign | 0x7c00 | if mantissa != 0 { 0x200 } else { 0 };
    }
    let half_exp = exp - 127 + 15;
    if half_exp >= 0x1f {
        return sign | 0x7c00;
    }
    if half_exp <= 0 {
        if half_exp < -10 {
            return sign;
        }
        // Subnormal.
        let m = mantissa | 0x80_0000;
        let shift = (14 - half_exp) as u32;
        let half_m = m >> shift;
        let rest = m & ((1 << shift) - 1);
        let halfway = 1 << (shift - 1);
        let rounded = if rest > halfway || (rest == halfway && half_m & 1 == 1) { half_m + 1 } else { half_m };
        return sign | rounded as u16;
    }
    let half_m = mantissa >> 13;
    let rest = mantissa & 0x1fff;
    let mut result = ((half_exp as u32) << 10) | half_m;
    if rest > 0x1000 || (rest == 0x1000 && half_m & 1 == 1) {
        // Puede pasar al exponente siguiente (o a infinito): es lo correcto.
        result += 1;
    }
    sign | result as u16
}

/// f16 → f32 (para las pruebas y para leer).
pub fn f16_to_f32(half: u16) -> f32 {
    let sign = ((half & 0x8000) as u32) << 16;
    let exp = ((half >> 10) & 0x1f) as u32;
    let mantissa = (half & 0x3ff) as u32;
    let bits = if exp == 0 {
        if mantissa == 0 {
            sign
        } else {
            // Subnormal: se normaliza.
            let mut e = 127 - 15 + 1;
            let mut m = mantissa;
            while m & 0x400 == 0 {
                m <<= 1;
                e -= 1;
            }
            sign | ((e as u32) << 23) | ((m & 0x3ff) << 13)
        }
    } else if exp == 0x1f {
        sign | 0x7f80_0000 | (mantissa << 13)
    } else {
        sign | ((exp + 127 - 15) << 23) | (mantissa << 13)
    };
    f32::from_bits(bits)
}

/// Primer cuadro del video con datos.
pub fn from_frame(info: &SurfaceInfo) -> i32 {
    (info.start_time * info.fps).round() as i32
}

/// El `.srf` completo en memoria.
pub fn encode_srf(info: &SurfaceInfo, data: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(SURFACE_HEADER_LEN + data.len() * 2);
    out.extend_from_slice(SURFACE_FOUR_CC);
    out.extend_from_slice(&SURFACE_VERSION.to_le_bytes());
    out.extend_from_slice(&(info.frames as i32).to_le_bytes());
    out.extend_from_slice(&from_frame(info).to_le_bytes());
    out.extend_from_slice(&(info.fps as f32).to_le_bytes());
    out.extend_from_slice(&(info.width as i32).to_le_bytes());
    out.extend_from_slice(&(info.height as i32).to_le_bytes());
    out.extend_from_slice(&info.limit_low.to_le_bytes());
    out.extend_from_slice(&info.limit_high.to_le_bytes());
    out.extend_from_slice(&0i32.to_le_bytes()); // type
    out.extend_from_slice(&0i32.to_le_bytes()); // dataInfoLength
    for value in data {
        out.extend_from_slice(&f32_to_f16(*value).to_le_bytes());
    }
    out
}

/// Lee el JSON, lo pasa a `target_fps` (si se da) y escribe el `.srf`.
pub fn import_surface_json(json_path: &Path, output_path: &Path, target_fps: Option<f64>) -> Result<SurfaceInfo, String> {
    let text = std::fs::read_to_string(json_path).map_err(|e| format!("No se pudo leer {}: {e}", json_path.display()))?;
    let (info, data) = parse_surface_json(&text)?;
    let (info, data) = match target_fps {
        Some(fps) if fps > 0.0 => resample(&info, &data, fps),
        _ => (info, data),
    };
    if let Some(parent) = output_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("No se pudo crear {}: {e}", parent.display()))?;
    }
    let bytes = encode_srf(&info, &data);
    // Se escribe aparte y se renombra: un corte a mitad no deja un .srf roto.
    let tmp = output_path.with_extension("srf.tmp");
    {
        let mut file = std::fs::File::create(&tmp).map_err(|e| format!("No se pudo crear {}: {e}", tmp.display()))?;
        file.write_all(&bytes).map_err(|e| format!("No se pudo escribir la superficie: {e}"))?;
    }
    std::fs::rename(&tmp, output_path).map_err(|e| format!("No se pudo guardar {}: {e}", output_path.display()))?;
    Ok(info)
}

/// Importa una superficie JSON a un `.srf` (a los cuadros por segundo del video).
#[tauri::command(async)]
pub fn surface_import_json(json_path: String, output_path: String, target_fps: Option<f64>) -> Result<SurfaceInfo, String> {
    import_surface_json(Path::new(&json_path), Path::new(&output_path), target_fps)
}

/// Una superficie de un partido entero (21 x 14 celdas a 50 cuadros por segundo) son unos 160 MB.
const MAX_SURFACE_FILE: u64 = 512 * 1024 * 1024;

/// Los bytes de un `.srf`, tal cual: sin pasar por base64 ni por el limite de las imagenes de los
/// presets, que dejaba sin leer las superficies de mas de un cuarto de hora.
fn read_surface(path: &Path) -> Result<Vec<u8>, String> {
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("srf")) {
        return Err(format!("{} no es una superficie (.srf)", path.display()));
    }
    let failed = |e: std::io::Error| format!("No se pudo leer {}: {e}", path.display());
    let size = std::fs::metadata(path).map_err(failed)?.len();
    if size > MAX_SURFACE_FILE {
        return Err(format!("La superficie {} pesa {} MB; el máximo es {} MB", path.display(), size >> 20, MAX_SURFACE_FILE >> 20));
    }
    std::fs::read(path).map_err(failed)
}

#[tauri::command(async)]
pub fn surface_read(path: String) -> Result<tauri::ipc::Response, String> {
    read_surface(Path::new(&path)).map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lee_superficies_grandes_y_solo_superficies() {
        // Una por prueba: con la misma, una se la borraba a la otra.
        let dir = crate::state::test_support::temp_dir();
        std::fs::create_dir_all(&dir).unwrap();
        let big = dir.join("grande.srf");
        // Mas que el limite de las imagenes de los presets (24 MB).
        std::fs::File::create(&big).unwrap().set_len(30 << 20).unwrap();
        assert_eq!(read_surface(&big).unwrap().len(), 30 << 20);
        std::fs::File::create(&big).unwrap().set_len(MAX_SURFACE_FILE + 1).unwrap();
        assert!(read_surface(&big).unwrap_err().contains("máximo"));
        assert!(read_surface(&dir.join("foto.png")).unwrap_err().contains("no es una superficie"));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn f16_ida_y_vuelta() {
        for v in [0.0f32, 1.0, -1.0, 0.5, 0.333, 65504.0, -100.0, 1e-5, 0.1] {
            let back = f16_to_f32(f32_to_f16(v));
            assert!((back - v).abs() <= v.abs() * 1e-3 + 1e-7, "{v} -> {back}");
        }
        assert_eq!(f32_to_f16(1.0), 0x3c00);
        assert_eq!(f32_to_f16(-2.0), 0xc000);
        assert_eq!(f32_to_f16(1e9), 0x7c00);
    }

    #[test]
    fn valida_el_json() {
        assert!(parse_surface_json(r#"{"fps":25,"width":2,"height":1,"frames":[[1,2,3]]}"#).unwrap_err().contains("necesita 2"));
        assert!(parse_surface_json(r#"{"fps":0,"width":2,"height":1,"frames":[[1,2]]}"#).is_err());
        let (info, data) = parse_surface_json(r#"{"fps":25,"width":2,"height":1,"low":-1,"high":1,"frames":[[1,2],[3,4]]}"#).unwrap();
        assert_eq!(info, SurfaceInfo { fps: 25.0, width: 2, height: 1, frames: 2, limit_low: -1.0, limit_high: 1.0, start_time: 0.0 });
        assert!(parse_surface_json(r#"{"fps":25,"width":1,"height":1,"startTime":-1,"frames":[[1]]}"#).is_err());
        assert_eq!(data, vec![1.0, 2.0, 3.0, 4.0]);
    }

    #[test]
    fn remuestrea_con_la_misma_duracion() {
        // 3 cuadros a 10 fps = 0,2 s; a 20 fps son 5 cuadros.
        let info = SurfaceInfo { fps: 10.0, width: 1, height: 1, frames: 3, limit_low: 0.0, limit_high: 1.0, start_time: 0.0 };
        let (out, data) = resample(&info, &[0.0, 1.0, 0.0], 20.0);
        assert_eq!(out.frames, 5);
        assert_eq!(out.fps, 20.0);
        assert_eq!(data, vec![0.0, 0.5, 1.0, 0.5, 0.0]);
        // Una celda sin dato no se mezcla con su vecina.
        let (_, data) = resample(&info, &[0.0, INVALID_VALUE, 0.0], 20.0);
        assert_eq!(data[1], INVALID_VALUE);
    }

    #[test]
    fn escribe_el_formato_de_metrica() {
        // Una por prueba: con la misma, una se la borraba a la otra.
        let dir = crate::state::test_support::temp_dir();
        let json = dir.join("s.json");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&json, r#"{"fps":25,"width":2,"height":2,"low":0,"high":1,"startTime":2.5,"frames":[[0,0.25,0.5,1]]}"#).unwrap();
        let out = dir.join("files").join("s.srf");
        let info = import_surface_json(&json, &out, Some(50.0)).unwrap();
        assert_eq!(info.frames, 1);
        let bytes = std::fs::read(&out).unwrap();
        assert_eq!(&bytes[0..4], b"SRF_");
        assert_eq!(i32::from_le_bytes(bytes[4..8].try_into().unwrap()), 1);
        assert_eq!(i32::from_le_bytes(bytes[8..12].try_into().unwrap()), 1);
        // startTime 2,5 s a 50 fps = cuadro 125.
        assert_eq!(i32::from_le_bytes(bytes[12..16].try_into().unwrap()), 125);
        assert_eq!(f32::from_le_bytes(bytes[16..20].try_into().unwrap()), 50.0);
        assert_eq!(i32::from_le_bytes(bytes[20..24].try_into().unwrap()), 2);
        assert_eq!(bytes.len(), SURFACE_HEADER_LEN + 4 * 2);
        let values: Vec<f32> = bytes[SURFACE_HEADER_LEN..].chunks(2).map(|c| f16_to_f32(u16::from_le_bytes([c[0], c[1]]))).collect();
        assert_eq!(values, vec![0.0, 0.25, 0.5, 1.0]);
        std::fs::remove_dir_all(&dir).ok();
    }
}
