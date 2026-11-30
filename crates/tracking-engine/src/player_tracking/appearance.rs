//! Firma de apariencia de un jugador: histograma de color del torso sin el
//! cesped. Barata, sin red neuronal y sin problemas de licencia.
//!
//! El histograma tiene 16 tonos x 4 saturaciones. Los pixeles poco saturados
//! (blanco, negro, gris) van a la columna de saturacion 0 y se separan por
//! brillo, para distinguir camisetas blancas de negras. El cesped se reconoce
//! por parecerse al del cuadro (`GrassColor`), asi una camiseta verde de otro
//! tono no se borra.

use super::geometry::BoxPx;

pub const HUE_BINS: usize = 16;
pub const SAT_BINS: usize = 4;
pub const SIGNATURE_LEN: usize = HUE_BINS * SAT_BINS;

/// Histograma normalizado (suma 1, o todo 0 si no hubo pixeles utiles).
pub type Signature = [f32; SIGNATURE_LEN];

/// Color HSV en la escala de OpenCV: H 0-179, S y V 0-255.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hsv {
    pub h: u8,
    pub s: u8,
    pub v: u8,
}

pub fn rgb_to_hsv(r: u8, g: u8, b: u8) -> Hsv {
    let (rf, gf, bf) = (f32::from(r), f32::from(g), f32::from(b));
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let delta = max - min;
    let s = if max <= 0.0 { 0.0 } else { 255.0 * delta / max };
    let mut h = if delta <= 0.0 {
        0.0
    } else if max == rf {
        60.0 * (gf - bf) / delta
    } else if max == gf {
        120.0 + 60.0 * (bf - rf) / delta
    } else {
        240.0 + 60.0 * (rf - gf) / delta
    };
    if h < 0.0 {
        h += 360.0;
    }
    Hsv { h: ((h / 2.0).round() as u32 % 180) as u8, s: s.round().min(255.0) as u8, v: max.round() as u8 }
}

/// Color tipico del cesped en un cuadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GrassColor {
    pub hue: u8,
    pub saturation: f32,
    pub value: f32,
}

impl GrassColor {
    fn is_grass(&self, p: Hsv) -> bool {
        (i32::from(p.h) - i32::from(self.hue)).abs() <= 6
            && (f32::from(p.s) - self.saturation).abs() <= 70.0
            && (f32::from(p.v) - self.value).abs() <= 80.0
    }
}

fn is_generic_grass(p: Hsv) -> bool {
    (30..=90).contains(&p.h) && p.s >= 35 && p.v >= 35
}

/// Imagen RGB empaquetada (3 bytes por pixel, por filas).
#[derive(Debug, Clone, Copy)]
pub struct RgbImage<'a> {
    pub data: &'a [u8],
    pub width: usize,
    pub height: usize,
}

impl RgbImage<'_> {
    fn hsv(&self, x: usize, y: usize) -> Hsv {
        let i = (y * self.width + x) * 3;
        rgb_to_hsv(self.data[i], self.data[i + 1], self.data[i + 2])
    }
}

/// Estima el color del cesped: pico del tono entre los pixeles verdosos y
/// saturados de los dos tercios de abajo (muestreados en una grilla).
pub fn estimate_grass(image: &RgbImage) -> Option<GrassColor> {
    let mut hist = [0u32; 180];
    let mut samples = Vec::new();
    let step_x = (image.width / 160).max(1);
    let step_y = (image.height / 135).max(1);
    for y in (image.height / 3..image.height).step_by(step_y) {
        for x in (0..image.width).step_by(step_x) {
            let p = image.hsv(x, y);
            if (25..=95).contains(&p.h) && p.s >= 40 && p.v >= 40 {
                hist[p.h as usize] += 1;
                samples.push(p);
            }
        }
    }
    if samples.len() < 200 {
        return None;
    }
    let smooth = |h: usize| -> u32 { (h.saturating_sub(2)..=(h + 2).min(179)).map(|k| hist[k]).sum() };
    let peak = (0..180).max_by_key(|&h| (smooth(h), std::cmp::Reverse(h)))?;
    let mut sats: Vec<f32> = Vec::new();
    let mut vals: Vec<f32> = Vec::new();
    for p in samples.iter().filter(|p| (i32::from(p.h) - peak as i32).abs() <= 6) {
        sats.push(f32::from(p.s));
        vals.push(f32::from(p.v));
    }
    Some(GrassColor { hue: peak as u8, saturation: median(&mut sats), value: median(&mut vals) })
}

fn median(values: &mut [f32]) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(|a, b| a.total_cmp(b));
    values[values.len() / 2]
}

/// Firma del torso de la caja (20-55 % del alto, 60 % central del ancho).
pub fn torso_signature(image: &RgbImage, b: &BoxPx, grass: Option<&GrassColor>) -> Signature {
    let mut hist = [0f32; SIGNATURE_LEN];
    let (w, h) = (b.width(), b.height());
    let x0 = (b.x1 + 0.2 * w).max(0.0) as usize;
    let x1 = ((b.x2 - 0.2 * w).min(image.width as f64)).max(0.0) as usize;
    let y0 = (b.y1 + 0.2 * h).max(0.0) as usize;
    let y1 = ((b.y1 + 0.55 * h).min(image.height as f64)).max(0.0) as usize;
    let mut count = 0usize;
    for y in y0..y1 {
        for x in x0..x1 {
            let p = image.hsv(x, y);
            let grass_pixel = match grass {
                Some(g) => g.is_grass(p),
                None => is_generic_grass(p),
            };
            if grass_pixel {
                continue;
            }
            hist[bin(p)] += 1.0;
            count += 1;
        }
    }
    if count < 4 {
        return [0.0; SIGNATURE_LEN];
    }
    let total = count as f32;
    for v in hist.iter_mut() {
        *v /= total;
    }
    hist
}

/// Mas oscuro que esto, el tono no es fiable (sombras, camisetas negras): va
/// a la columna sin tono, como los grises.
const DARK_VALUE: u8 = 70;

fn bin(p: Hsv) -> usize {
    if p.s < 50 || p.v < DARK_VALUE {
        // Gris u oscuro: el brillo ocupa el lugar del tono en la columna S = 0.
        let v_bin = (usize::from(p.v) * HUE_BINS / 256).min(HUE_BINS - 1);
        v_bin * SAT_BINS
    } else {
        let h_bin = (usize::from(p.h) * HUE_BINS / 180).min(HUE_BINS - 1);
        let s_bin = (usize::from(p.s) * SAT_BINS / 256).clamp(1, SAT_BINS - 1);
        h_bin * SAT_BINS + s_bin
    }
}

pub fn is_empty(s: &Signature) -> bool {
    s.iter().all(|&v| v == 0.0)
}

/// Coeficiente de Bhattacharyya (1 = iguales, 0 = nada en comun).
pub fn similarity(a: &Signature, b: &Signature) -> f64 {
    a.iter().zip(b.iter()).map(|(&x, &y)| f64::from(x * y).sqrt()).sum()
}

/// Distancia de Hellinger (0 = iguales, 1 = nada en comun).
pub fn hellinger(a: &Signature, b: &Signature) -> f64 {
    (1.0 - similarity(a, b)).max(0.0).sqrt()
}

/// Promedio normalizado de varias firmas (las vacias no cuentan).
pub fn mean_signature<'a>(signatures: impl Iterator<Item = &'a Signature>) -> Signature {
    let mut acc = [0f32; SIGNATURE_LEN];
    for s in signatures.filter(|s| !is_empty(s)) {
        for (a, v) in acc.iter_mut().zip(s.iter()) {
            *a += v;
        }
    }
    normalize(&mut acc);
    acc
}

pub fn normalize(s: &mut Signature) {
    let total: f32 = s.iter().sum();
    if total > 0.0 {
        for v in s.iter_mut() {
            *v /= total;
        }
    }
}

/// Mezcla exponencial: `alpha * a + (1 - alpha) * b`, renormalizada.
pub fn blend(a: &Signature, b: &Signature, alpha: f32) -> Signature {
    if is_empty(b) {
        return *a;
    }
    if is_empty(a) {
        return *b;
    }
    let mut out = [0f32; SIGNATURE_LEN];
    for i in 0..SIGNATURE_LEN {
        out[i] = alpha * a[i] + (1.0 - alpha) * b[i];
    }
    normalize(&mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(w: usize, h: usize, f: impl Fn(usize, usize) -> [u8; 3]) -> Vec<u8> {
        let mut data = Vec::with_capacity(w * h * 3);
        for y in 0..h {
            for x in 0..w {
                data.extend_from_slice(&f(x, y));
            }
        }
        data
    }

    #[test]
    fn hsv_coincide_con_opencv() {
        assert_eq!(rgb_to_hsv(255, 0, 0), Hsv { h: 0, s: 255, v: 255 });
        assert_eq!(rgb_to_hsv(0, 255, 0), Hsv { h: 60, s: 255, v: 255 });
        assert_eq!(rgb_to_hsv(0, 0, 255), Hsv { h: 120, s: 255, v: 255 });
        assert_eq!(rgb_to_hsv(128, 128, 128), Hsv { h: 0, s: 0, v: 128 });
    }

    #[test]
    fn el_cesped_no_entra_en_la_firma_y_la_camiseta_si() {
        // Cesped verde claro con una camiseta roja en el medio.
        let (w, h) = (400, 300);
        let data = image(w, h, |x, y| if (180..220).contains(&x) && (100..200).contains(&y) { [200, 20, 30] } else { [70, 140, 40] });
        let img = RgbImage { data: &data, width: w, height: h };
        let grass = estimate_grass(&img).expect("cesped");
        let caja = BoxPx { x1: 170.0, y1: 80.0, x2: 230.0, y2: 260.0 };
        let firma = torso_signature(&img, &caja, Some(&grass));
        let rojo = bin(rgb_to_hsv(200, 20, 30));
        assert!(firma[rojo] > 0.9, "firma roja {}", firma[rojo]);
    }

    #[test]
    fn camisetas_iguales_se_parecen_y_distintas_no() {
        let mut a = [0f32; SIGNATURE_LEN];
        a[5] = 0.7;
        a[9] = 0.3;
        let mut b = [0f32; SIGNATURE_LEN];
        b[40] = 1.0;
        assert!((similarity(&a, &a) - 1.0).abs() < 1e-6);
        assert!(hellinger(&a, &b) > 0.99);
    }
}
