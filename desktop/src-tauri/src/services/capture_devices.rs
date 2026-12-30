// Dispositivos de captura por DirectShow (Windows), como la fuente «Device» de
// Metrica: la lista de cámaras y sus formatos (resolución, cuadros por segundo,
// códec). FFmpeg los enumera con `-list_devices` y `-list_options`.
use serde::Serialize;
use std::process::Stdio;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDevice {
    pub name: String,
    pub alternative_name: String,
    /// `video` o `audio`.
    pub kind: String,
    /// Como Metrica (`isDeckLink`): tarjetas Blackmagic DeckLink.
    pub is_deck_link: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDeviceSetting {
    /// Texto que se muestra: `Nombre (1920x1080@30fps)`, como `getSourceName` de Metrica.
    pub label: String,
    pub min_framerate: f64,
    pub max_framerate: f64,
    pub width: u32,
    pub height: u32,
    pub pixel_format: String,
    pub codec: String,
    pub has_video: bool,
    pub has_audio: bool,
}

fn is_deck_link(name: &str) -> bool {
    name.to_ascii_lowercase().contains("decklink")
}

/// Lee la salida de `ffmpeg -list_devices true -f dshow -i dummy` (va por stderr).
pub fn parse_device_list(output: &str) -> Vec<CaptureDevice> {
    let mut devices: Vec<CaptureDevice> = Vec::new();
    // Desde dónde están los del último nombre leído.
    let mut last = 0;
    for line in output.lines() {
        // Líneas de dispositivo: `"Nombre" (video)`, `"Nombre" (audio)` o, si da las dos cosas,
        // `"Nombre" (video, audio)`: entonces sale en las dos listas.
        let Some(start) = line.find('"') else {
            continue;
        };
        let rest = &line[start + 1..];
        let Some(end) = rest.rfind('"') else { continue };
        let name = &rest[..end];
        if let Some(at) = line.find("Alternative name \"") {
            // Va justo después de su dispositivo.
            let alternative = &line[at + "Alternative name \"".len()..];
            let alternative = &alternative[..alternative.rfind('"').unwrap_or(alternative.len())];
            for device in devices[last..].iter_mut() {
                device.alternative_name = alternative.to_string();
            }
            continue;
        }
        last = devices.len();
        let kinds = rest[end + 1..].trim().trim_start_matches('(').trim_end_matches(')');
        for kind in kinds.split(',').map(str::trim).filter(|kind| matches!(*kind, "video" | "audio")) {
            devices.push(CaptureDevice {
                name: name.to_string(),
                alternative_name: String::new(),
                kind: kind.to_string(),
                is_deck_link: is_deck_link(name),
            });
        }
    }
    devices
}

/// Un formato que reporta `-list_options`: `vcodec=mjpeg  min s=1280x720 fps=30 max s=1280x720 fps=30`.
#[derive(Debug, Clone, PartialEq)]
pub struct DeviceOption {
    pub kind: String,
    pub value: String,
    pub min_width: u32,
    pub min_height: u32,
    pub min_fps: f64,
    pub max_width: u32,
    pub max_height: u32,
    pub max_fps: f64,
}

/// Lee la salida de `-list_options true` de un dispositivo.
pub fn parse_options(output: &str) -> Vec<DeviceOption> {
    let mut options = Vec::new();
    for line in output.lines() {
        let Some(at) = line.find("min s=") else {
            continue;
        };
        let head = line[..at].trim_end();
        let Some((kind, value)) = head
            .rsplit_once(|c: char| c.is_whitespace())
            .and_then(|(_, pair)| pair.split_once('='))
        else {
            continue;
        };
        // Tras `min s=WxH fps=F max s=WxH fps=F`: [min, s=WxH, fps=F, max, s=WxH, fps=F].
        let tokens: Vec<&str> = line[at..].split_whitespace().collect();
        if tokens.len() < 6 {
            continue;
        }
        let (Some((min_w, min_h)), Some((max_w, max_h))) = (
            tokens[1].strip_prefix("s=").and_then(|v| v.split_once('x')),
            tokens[4].strip_prefix("s=").and_then(|v| v.split_once('x')),
        ) else {
            continue;
        };
        let (Ok(min_w), Ok(min_h), Ok(max_w), Ok(max_h)) =
            (min_w.parse(), min_h.parse(), max_w.parse(), max_h.parse())
        else {
            continue;
        };
        let (Some(min_fps), Some(max_fps)) = (
            tokens[2].strip_prefix("fps="),
            tokens[5].strip_prefix("fps="),
        ) else {
            continue;
        };
        let (Ok(min_fps), Ok(max_fps)) = (min_fps.parse(), max_fps.parse()) else {
            continue;
        };
        options.push(DeviceOption {
            kind: kind.to_string(),
            value: value.to_string(),
            min_width: min_w,
            min_height: min_h,
            min_fps,
            max_width: max_w,
            max_height: max_h,
            max_fps,
        });
    }
    options
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// Como `sanitizeSource` de Metrica: redondea los cuadros, ordena por ancho, alto y
/// cuadros (de mayor a menor) y quita los duplicados por etiqueta (algunas cámaras
/// reportan el mismo formato dos veces, p. ej. Logitech C920).
pub fn sanitize(
    name: &str,
    options: &[DeviceOption],
    has_video: bool,
    has_audio: bool,
) -> Vec<CaptureDeviceSetting> {
    let mut settings: Vec<CaptureDeviceSetting> = options
        .iter()
        .map(|o| CaptureDeviceSetting {
            label: String::new(),
            min_framerate: round2(o.min_fps),
            max_framerate: round2(o.max_fps),
            width: o.max_width,
            height: o.max_height,
            pixel_format: if o.kind == "pixel_format" {
                o.value.clone()
            } else {
                String::new()
            },
            codec: if o.kind == "vcodec" {
                o.value.clone()
            } else {
                String::new()
            },
            has_video,
            has_audio,
        })
        .map(|mut s| {
            s.label = label(name, &s);
            s
        })
        .collect();
    settings.sort_by(|a, b| {
        b.width
            .cmp(&a.width)
            .then(b.height.cmp(&a.height))
            .then(b.max_framerate.total_cmp(&a.max_framerate))
    });
    let mut seen = std::collections::HashSet::new();
    settings.retain(|s| seen.insert(s.label.clone()));
    settings
}

/// Texto de un formato, como `getSourceName` de Metrica.
pub fn label(name: &str, setting: &CaptureDeviceSetting) -> String {
    format!(
        "{name} ({}x{}@{}fps)",
        setting.width, setting.height, setting.max_framerate
    )
}

#[cfg(windows)]
fn run_ffmpeg(args: &[&str]) -> Result<String, String> {
    let output = crate::services::ffmpeg::command("ffmpeg")
        .args(["-hide_banner", "-nostdin"])
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("no se pudo ejecutar FFmpeg: {e}"))?;
    // FFmpeg escribe la lista por stderr; el código de salida no sirve para esto.
    Ok(format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    ))
}

#[cfg(not(windows))]
fn run_ffmpeg(_args: &[&str]) -> Result<String, String> {
    Err("la captura por DirectShow solo existe en Windows".into())
}

/// Cámaras y micrófonos que ve el sistema.
#[tauri::command]
pub async fn capture_device_list() -> Result<Vec<CaptureDevice>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        run_ffmpeg(&["-list_devices", "true", "-f", "dshow", "-i", "dummy"])
            .map(|out| parse_device_list(&out))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Formatos de un dispositivo, ya ordenados y sin duplicados.
#[tauri::command]
pub async fn capture_device_settings(
    name: String,
    has_audio: bool,
) -> Result<Vec<CaptureDeviceSetting>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = format!("video={name}");
        let out = run_ffmpeg(&["-list_options", "true", "-f", "dshow", "-i", &input])?;
        let options = parse_options(&out);
        let has_video = options
            .iter()
            .any(|o| o.kind == "vcodec" || o.kind == "pixel_format");
        Ok(sanitize(&name, &options, has_video, has_audio))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    // Salida real de FFmpeg 9.0.2 en el equipo de prueba (webcam USB y cámara virtual de OBS).
    const LIST: &str = r#"[in#0 @ 0000000000007c43c0] "USB2.0 HD UVC WebCam" (video)
[in#0 @ 0000000000007c43c0]   Alternative name "@device_pnp_\\?\usb#vid_13d3&pid_56a8&mi_00#8&2361c5f6&0&0000#{65e8773d-8f56-11d0-a3b9-00a0c9223196}\global"
[in#0 @ 0000000000007c43c0] "OBS Virtual Camera" (video)
[in#0 @ 0000000000007c43c0]   Alternative name "@device_sw_{860BB310-5D01-11D0-BD3B-00A0C911CE86}\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}"
[in#0 @ 0000000000007c43c0] "Micrófono (Realtek(R) Audio)" (audio)
[in#0 @ 0000000000007c43c0]   Alternative name "@device_cm_{33D9A762-90C8-11D0-BD43-00A0C911CE86}\wave_{514D6D73-851C-4139-87BF-FBC3D02C8DCF}"
[in#0 @ 0000000000007c43c0] "Blackmagic DeckLink 4K Pro (1)" (video)
Error opening input file dummy."#;

    const OPTIONS: &str = r#"[in#0 @ 00000000007d3980] DirectShow video device options (from video devices)
[in#0 @ 00000000007d3980]  Pin "Capturar" (alternative pin name "Capturar")
[in#0 @ 00000000007d3980]   vcodec=mjpeg  min s=1280x720 fps=30 max s=1280x720 fps=30
[in#0 @ 00000000007d3980]   vcodec=mjpeg  min s=640x480 fps=30 max s=640x480 fps=30
[in#0 @ 00000000007d3980]   pixel_format=yuyv422  min s=1280x720 fps=10 max s=1280x720 fps=10
[in#0 @ 00000000007d3980]   pixel_format=yuyv422  min s=640x480 fps=30 max s=640x480 fps=30
[in#0 @ 00000000007d3980]   pixel_format=yuyv422  min s=352x288 fps=29.97 max s=352x288 fps=29.97
Error opening input file video=USB2.0 HD UVC WebCam."#;

    #[test]
    fn una_capturadora_con_video_y_audio_sale_en_las_dos_listas() {
        let output = "[dshow] \"OBS\" (none)\n[dshow]   Alternative name \"@obs\"\n[dshow] \"HDMI\" (video, audio)\n[dshow]   Alternative name \"@hdmi\"\n[dshow] \"Mic\" (audio)\n[dshow]   Alternative name \"@mic\"\n";
        let found: Vec<_> = parse_device_list(output).into_iter().map(|d| (d.name, d.kind, d.alternative_name)).collect();
        let expected = [("HDMI", "video", "@hdmi"), ("HDMI", "audio", "@hdmi"), ("Mic", "audio", "@mic")];
        assert_eq!(found, expected.map(|(a, b, c)| (a.to_string(), b.to_string(), c.to_string())));
    }

    #[test]
    fn lista_dispositivos_con_tipo_alternativo_y_decklink() {
        let devices = parse_device_list(LIST);
        assert_eq!(devices.len(), 4);
        assert_eq!(devices[0].name, "USB2.0 HD UVC WebCam");
        assert_eq!(devices[0].kind, "video");
        assert!(devices[0].alternative_name.starts_with("@device_pnp_"));
        assert_eq!(devices[2].kind, "audio");
        assert!(devices[3].is_deck_link);
        assert!(!devices[0].is_deck_link);
    }

    #[test]
    fn lee_formatos_de_video_y_los_ordena_sin_duplicados() {
        let options = parse_options(OPTIONS);
        assert_eq!(options.len(), 5);
        let settings = sanitize("USB2.0 HD UVC WebCam", &options, true, false);
        // 1280x720 aparece dos veces (mjpeg 30 fps y yuyv 10 fps): son etiquetas distintas.
        assert_eq!(settings[0].label, "USB2.0 HD UVC WebCam (1280x720@30fps)");
        assert_eq!(settings[1].label, "USB2.0 HD UVC WebCam (1280x720@10fps)");
        assert_eq!(settings[2].label, "USB2.0 HD UVC WebCam (640x480@30fps)");
        // Los cuadros se redondean a 2 decimales y el orden baja por resolución.
        assert_eq!(settings.last().unwrap().max_framerate, 29.97);
        assert_eq!(settings[0].codec, "mjpeg");
        assert_eq!(settings[settings.len() - 1].pixel_format, "yuyv422");
    }

    #[test]
    fn quita_formatos_con_la_misma_etiqueta() {
        let repeated =
            format!("{OPTIONS}\n[in#0] vcodec=mjpeg  min s=1280x720 fps=30 max s=1280x720 fps=30");
        let settings = sanitize("Cam", &parse_options(&repeated), true, false);
        let labels: Vec<&str> = settings.iter().map(|s| s.label.as_str()).collect();
        assert_eq!(
            labels
                .iter()
                .filter(|l| **l == "Cam (1280x720@30fps)")
                .count(),
            1
        );
    }

    #[test]
    fn una_salida_sin_dispositivos_da_lista_vacia() {
        assert!(parse_device_list("nada que ver").is_empty());
        assert!(parse_options("nada que ver").is_empty());
    }
}
