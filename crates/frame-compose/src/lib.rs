//! Pone la capa de los dibujos (RGBA transparente, tal como la pinta el lienzo) sobre un cuadro
//! I420 BT.709 de rango limitado. Trabaja en la CPU y solo donde hay dibujo, así vale igual con
//! cualquier tarjeta gráfica y el video no tiene que pasar por el lienzo.
//!
//! El recorte del césped repite a `chroma-key.renderer.ts`: los dibujos marcados van debajo de
//! los jugadores. Si cambia allí, hay que cambiarlo aquí.

pub mod link;

/// Color del césped a recortar (sRGB de 0 a 1), con su umbral y su suavizado.
#[derive(Debug, Clone, Copy)]
pub struct GrassColor {
    pub rgb: [f32; 3],
    pub threshold: f32,
    pub smoothing: f32,
}

#[derive(Debug, Clone, Default)]
pub struct Grass {
    pub colors: Vec<GrassColor>,
    /// Radio del desenfoque de la máscara, en puntos de la máscara.
    pub blur: f32,
    /// Tamaño de la máscara respecto del video (0 a 1).
    pub resolution: f32,
}

/// Un trozo de la capa: colores sRGB ya multiplicados por su opacidad.
#[derive(Debug, Clone, Copy)]
pub struct Layer<'a> {
    /// Va debajo de los jugadores (usa el recorte del césped).
    pub under: bool,
    pub x: usize,
    /// Primera fila contando desde abajo, como `readPixels`.
    pub bottom: usize,
    pub width: usize,
    pub height: usize,
    /// Filas de abajo hacia arriba.
    pub rgba: &'a [u8],
}

/// Ancho mínimo de la máscara (como `MinMaskWidth`).
const MIN_MASK_WIDTH: f32 = 1280.0;
const LAYER_HEADER: usize = 20;

/// Lee un mensaje de la app: segundo del video (f64), cantidad de capas (u32), por cada una
/// `under, x, bottom, width, height` (u32) y después los píxeles de todas, seguidos.
pub fn parse(bytes: &[u8]) -> Result<(f64, Vec<Layer<'_>>), String> {
    let short = || "la capa de dibujos llegó incompleta".to_string();
    let number = |at: usize| -> Result<usize, String> {
        let b = bytes.get(at..at + 4).ok_or_else(short)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    };
    let seconds = f64::from_le_bytes(
        bytes
            .get(..8)
            .ok_or_else(short)?
            .try_into()
            .map_err(|_| short())?,
    );
    let count = number(8)?;
    if !seconds.is_finite() || count > 2 {
        return Err("la capa de dibujos no es válida".into());
    }
    let mut pixels = 12 + count * LAYER_HEADER;
    let mut layers = Vec::with_capacity(count);
    for i in 0..count {
        let at = 12 + i * LAYER_HEADER;
        let (width, height) = (number(at + 12)?, number(at + 16)?);
        let size = width
            .checked_mul(height)
            .and_then(|v| v.checked_mul(4))
            .ok_or_else(short)?;
        let end = pixels.checked_add(size).ok_or_else(short)?;
        layers.push(Layer {
            under: number(at)? != 0,
            x: number(at + 4)?,
            bottom: number(at + 8)?,
            width,
            height,
            rgba: bytes.get(pixels..end).ok_or_else(short)?,
        });
        pixels = end;
    }
    if pixels != bytes.len() {
        return Err("la capa de dibujos no mide lo que dice".into());
    }
    Ok((seconds, layers))
}

fn smoothstep(from: f32, to: f32, x: f32) -> f32 {
    let t = ((x - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// El cuadro del video, para leer sus colores.
struct Picture<'a> {
    luma: &'a [u8],
    u: &'a [u8],
    v: &'a [u8],
    width: usize,
    height: usize,
}

impl Picture<'_> {
    /// sRGB de un píxel; el color, a media resolución, se suaviza como en la GPU.
    fn rgb(&self, x: usize, y: usize) -> [f32; 3] {
        let (cw, ch) = (self.width / 2, self.height / 2);
        // El punto de color cae entre dos píxeles: a 1/4 del más cercano y 3/4 del otro. Con
        // enteros da lo mismo que `(x - 0.5) / 2` y su parte entera, que son lentos.
        let near = |v: usize, max: usize| {
            let (first, t) = if v % 2 == 0 { ((v / 2).saturating_sub(1), 0.75) } else { (v / 2, 0.25) };
            // En el primer píxel los dos vecinos son el mismo punto.
            let second = if v == 0 { 0 } else { first + 1 };
            (first.min(max - 1), second.min(max - 1), t)
        };
        let ((x0, x1, tx), (y0, y1, ty)) = (near(x, cw), near(y, ch));
        let sample = |plane: &[u8]| {
            let at = |x: usize, y: usize| f32::from(plane[y * cw + x]);
            (lerp(
                lerp(at(x0, y0), at(x1, y0), tx),
                lerp(at(x0, y1), at(x1, y1), tx),
                ty,
            ) - 128.0)
                / 224.0
        };
        let luma = (f32::from(self.luma[y * self.width + x]) - 16.0) / 219.0;
        let (u, v) = (sample(self.u), sample(self.v));
        [
            luma + 1.5748 * v,
            luma - 0.187_324 * u - 0.468_124 * v,
            luma + 1.8556 * u,
        ]
        .map(|c| c.clamp(0.0, 1.0))
    }
}

/// Máscara del césped de un cuadro: se calcula solo donde se pregunta.
struct Mask<'a> {
    picture: Picture<'a>,
    grass: &'a Grass,
    width: usize,
    height: usize,
    /// Zona de la máscara que se guarda: esquina y tamaño.
    area: (usize, usize, usize, usize),
    values: Vec<f32>,
}

impl<'a> Mask<'a> {
    /// `zone`: lo que se va a preguntar (x, y, ancho y alto, en píxeles del cuadro).
    fn new(picture: Picture<'a>, grass: &'a Grass, zone: (usize, usize, usize, usize)) -> Self {
        let resolution = if grass.resolution.is_finite() {
            grass.resolution.clamp(0.05, 1.0)
        } else {
            0.33
        };
        let factor = resolution
            .max(MIN_MASK_WIDTH / picture.width as f32)
            .min(1.0);
        let even = |v: usize| (((v as f32 * factor / 2.0).round() as usize) * 2).max(2);
        let (width, height) = (even(picture.width), even(picture.height));
        let reach = grass.blur.ceil() as usize + 2;
        let span = |from: usize, size: usize, full: usize, mask: usize| {
            let scale = mask as f32 / full as f32;
            let first = ((from as f32 * scale) as usize).saturating_sub(reach);
            let last = (((from + size) as f32 * scale).ceil() as usize + reach).min(mask);
            (first, last.max(first + 1) - first)
        };
        let (x, w) = span(zone.0, zone.2, picture.width, width);
        let (y, h) = span(zone.1, zone.3, picture.height, height);
        Self {
            picture,
            grass,
            width,
            height,
            area: (x, y, w, h),
            values: vec![f32::NAN; w * h],
        }
    }

    /// 0 sobre el césped, 1 sobre un jugador.
    fn solid(&self, x: usize, y: usize) -> f32 {
        let p = &self.picture;
        let rgb = if self.width == p.width && self.height == p.height {
            p.rgb(x, y)
        } else {
            // Máscara más chica que el video: se lee entre píxeles, como la textura.
            let at = |v: usize, mask: usize, full: usize| {
                let c = ((v as f32 + 0.5) * full as f32 / mask as f32 - 0.5).max(0.0);
                (c as usize, (c as usize + 1).min(full - 1), c.fract())
            };
            let (x0, x1, tx) = at(x, self.width, p.width);
            let (y0, y1, ty) = at(y, self.height, p.height);
            let (a, b, c, d) = (p.rgb(x0, y0), p.rgb(x1, y0), p.rgb(x0, y1), p.rgb(x1, y1));
            [0, 1, 2].map(|i| lerp(lerp(a[i], b[i], tx), lerp(c[i], d[i], tx), ty))
        };
        let mut alpha = 1.0f32;
        for color in &self.grass.colors {
            let d: f32 = (0..3).map(|i| (color.rgb[i] - rgb[i]).powi(2)).sum();
            alpha = alpha.min(smoothstep(
                color.threshold,
                color.threshold + color.smoothing,
                d.sqrt(),
            ));
        }
        // La máscara de la GPU guarda 8 bits.
        f32::from((alpha * 255.0 + 0.5) as u8) / 255.0
    }

    fn taps_down(&self, y: usize) -> Taps {
        Taps::new(y, self.picture.height, self.height, self.grass.blur.max(0.0))
    }

    fn texel(&mut self, x: usize, y: usize) -> f32 {
        let (ax, ay, aw, ah) = self.area;
        if x < ax || y < ay || x >= ax + aw || y >= ay + ah {
            return self.solid(x, y);
        }
        let at = (y - ay) * aw + x - ax;
        if self.values[at].is_nan() {
            self.values[at] = self.solid(x, y);
        }
        self.values[at]
    }
}

/// Puntos de la máscara, en un sentido, que pesan en un píxel: el desenfoque 1-2-1 leído entre
/// puntos, con los repetidos ya sumados. En los dos sentidos multiplicados dan `Mask::covered`.
#[derive(Clone, Copy, Default)]
struct Taps {
    points: [(usize, f32); 6],
    count: usize,
}

impl Taps {
    fn new(pixel: usize, full: usize, mask: usize, blur: f32) -> Self {
        let center = if full == mask {
            pixel as f32
        } else {
            (pixel as f32 + 0.5) * mask as f32 / full as f32 - 0.5
        };
        let mut taps = Self::default();
        for (offset, weight) in [(-blur, 0.25), (0.0, 0.5), (blur, 0.25)] {
            let at = center + offset;
            let t = at - at.floor();
            for (point, share) in [(at.floor(), 1.0 - t), (at.floor() + 1.0, t)] {
                if share > 0.0 {
                    taps.add((point.max(0.0) as usize).min(mask - 1), weight * share);
                }
            }
        }
        taps
    }

    fn add(&mut self, point: usize, weight: f32) {
        if let Some(known) = self.points[..self.count].iter_mut().find(|p| p.0 == point) {
            known.1 += weight;
        } else {
            self.points[self.count] = (point, weight);
            self.count += 1;
        }
    }

    fn iter(&self) -> impl Iterator<Item = (usize, f32)> + '_ {
        self.points[..self.count].iter().copied()
    }
}

/// Sumas a lo ancho de cada fila de la máscara, guardadas al calcularlas: las filas vecinas de la
/// imagen usan casi las mismas, y sin guardarlas cada píxel leía 36 puntos.
struct RowSums {
    columns: Vec<Taps>,
    first_row: usize,
    values: Vec<f32>,
}

impl RowSums {
    fn new(mask: &Mask<'_>, left: usize, width: usize) -> Self {
        let blur = mask.grass.blur.max(0.0);
        let (_, first_row, _, rows) = mask.area;
        Self {
            columns: (left..left + width).map(|x| Taps::new(x, mask.picture.width, mask.width, blur)).collect(),
            first_row,
            values: vec![f32::NAN; rows * width],
        }
    }

    /// Cuánto tapa el video al dibujo en la columna `x` de la capa.
    fn covered(&mut self, mask: &mut Mask<'_>, x: usize, down: &Taps) -> f32 {
        let width = self.columns.len();
        down.iter()
            .map(|(row, weight)| {
                let known = &mut self.values[(row - self.first_row) * width + x];
                if known.is_nan() {
                    *known = self.columns[x].iter().map(|(column, share)| share * mask.texel(column, row)).sum();
                }
                weight * *known
            })
            .sum()
    }
}

/// Pinta varios cuadros a la vez y los entrega en su orden: `read` da el cuadro `i`, `paint` lo
/// modifica (en cualquier hilo) y `write` los recibe del primero al último, en este hilo. Al
/// primer error se corta todo.
pub fn paint_in_order(
    frames: usize,
    workers: usize,
    mut read: impl FnMut(usize) -> Result<Vec<u8>, String> + Send,
    paint: impl Fn(usize, &mut Vec<u8>) -> Result<(), String> + Sync,
    mut write: impl FnMut(usize, Vec<u8>) -> Result<(), String>,
) -> Result<(), String> {
    use std::sync::mpsc::sync_channel;
    let workers = workers.max(1);
    std::thread::scope(|scope| {
        let (mut entries, mut exits) = (Vec::new(), Vec::new());
        for _ in 0..workers {
            // Poca cola: cada cuadro en espera ocupa memoria.
            let (entry, pending) = sync_channel::<(usize, Result<Vec<u8>, String>)>(1);
            let (painted, exit) = sync_channel(1);
            let paint = &paint;
            scope.spawn(move || {
                for (i, frame) in pending {
                    let done = frame.and_then(|mut frame| paint(i, &mut frame).map(|()| frame));
                    if painted.send(done).is_err() {
                        break;
                    }
                }
            });
            entries.push(entry);
            exits.push(exit);
        }
        scope.spawn(move || {
            for i in 0..frames {
                let frame = read(i);
                let failed = frame.is_err();
                if entries[i % workers].send((i, frame)).is_err() || failed {
                    break;
                }
            }
        });
        // Al salir se sueltan las colas y los hilos terminan solos.
        let exits = exits;
        for i in 0..frames {
            let frame = exits[i % workers]
                .recv()
                .map_err(|_| "se cortó la composición de los dibujos".to_string())??;
            write(i, frame)?;
        }
        Ok(())
    })
}

/// Pinta las capas, en orden, sobre `frame` (I420 de `width` × `height`, pares).
pub fn compose(
    frame: &mut [u8],
    width: usize,
    height: usize,
    layers: &[Layer<'_>],
    grass: &Grass,
) -> Result<(), String> {
    if width == 0
        || height == 0
        || width % 2 != 0
        || height % 2 != 0
        || frame.len() != width * height * 3 / 2
    {
        return Err("el cuadro no es I420 del tamaño de la salida".into());
    }
    for layer in layers {
        let fits = layer.x + layer.width <= width && layer.bottom + layer.height <= height;
        if !fits
            || layer.rgba.len() != layer.width * layer.height * 4
            || layer.x % 2 != 0
            || layer.bottom % 2 != 0
            || layer.width % 2 != 0
            || layer.height % 2 != 0
        {
            return Err("la capa de dibujos no cabe en el cuadro".into());
        }
    }
    for layer in layers.iter().filter(|layer| !layer.rgba.is_empty()) {
        blend(frame, width, height, layer, grass, mask_workers(layer));
    }
    Ok(())
}

/// Hilos para medir qué tapa cada jugador: uno en dibujos chicos, hasta cuatro en los grandes
/// (una zona de media cancha a 1080p). La mitad del equipo queda para FFmpeg.
fn mask_workers(layer: &Layer<'_>) -> usize {
    let available = std::thread::available_parallelism().map_or(1, |n| n.get() / 2).clamp(1, 4);
    available.min(1 + layer.width * layer.height / 100_000)
}

fn blend(
    frame: &mut [u8],
    width: usize,
    height: usize,
    layer: &Layer<'_>,
    grass: &Grass,
    workers: usize,
) {
    let top = height - layer.bottom - layer.height;
    let stride = layer.width * 4;
    // Filas del trozo contadas desde arriba.
    let row_of = |y: usize| &layer.rgba[(layer.height - 1 - y) * stride..][..stride];
    // Bloques de 2×2 con algo pintado en cada par de filas: casi todo el trozo suele estar vacío.
    let spans: Vec<(usize, usize)> = (0..layer.height / 2)
        .map(|by| {
            let (a, b) = (painted(row_of(by * 2)), painted(row_of(by * 2 + 1)));
            (a.0.min(b.0) / 2, a.1.max(b.1).div_ceil(2))
        })
        .collect();
    // Lo que tapa cada jugador se mide antes de pintar: después, el césped ya no sería césped.
    let covered = (layer.under && !grass.colors.is_empty()).then(|| {
        let (luma, chroma) = frame.split_at(width * height);
        let (u, v) = chroma.split_at(width * height / 4);
        let mut out = vec![0.0f32; layer.width * layer.height];
        // Pares de filas por franja: cada hilo mide la suya con su propia máscara.
        let pairs = (layer.height / 2).div_ceil(workers.max(1)).max(1);
        let measure = |band: usize, out: &mut [f32]| {
            let first = band * pairs * 2;
            let picture = Picture { luma, u, v, width, height };
            let mut mask = Mask::new(picture, grass, (layer.x, top + first, layer.width, out.len() / layer.width));
            let mut sums = RowSums::new(&mask, layer.x, layer.width);
            for (dy, line) in out.chunks_exact_mut(layer.width).enumerate() {
                let y = first + dy;
                let (from, to) = spans[y / 2];
                let row = row_of(y);
                let across = mask.taps_down(top + y);
                for x in from * 2..to * 2 {
                    if row[x * 4 + 3] != 0 {
                        line[x] = sums.covered(&mut mask, x, &across);
                    }
                }
            }
        };
        let measure = &measure;
        std::thread::scope(|scope| {
            let mut bands = out.chunks_mut(pairs * 2 * layer.width).enumerate();
            let own = bands.next();
            for (band, out) in bands {
                scope.spawn(move || measure(band, out));
            }
            if let Some((band, out)) = own {
                measure(band, out);
            }
        });
        out
    });
    let (luma, chroma) = frame.split_at_mut(width * height);
    let (u, v) = chroma.split_at_mut(width * height / 4);
    let byte = |value: f32| (value + 0.5).clamp(0.0, 255.0) as u8;
    // Cada hilo pinta una franja de pares de filas: no comparten ni luz ni color.
    let pairs = (layer.height / 2).div_ceil(workers.max(1)).max(1);
    let paint = |band: usize, luma: &mut [u8], u: &mut [u8], v: &mut [u8]| {
        let first = band * pairs;
        for (row, &(from, to)) in spans[first..].iter().take(luma.len() / (width * 2)).enumerate() {
            let by = first + row;
            let rows = [row_of(by * 2), row_of(by * 2 + 1)];
            for bx in from..to {
                // Bloque de 2×2: comparte un punto de color.
                let mut sum = [0.0f32; 4];
                for (dy, line) in rows.iter().enumerate() {
                    for dx in 0..2 {
                        let (x, y) = (bx * 2 + dx, by * 2 + dy);
                        let pixel = &line[x * 4..x * 4 + 4];
                        if pixel[3] == 0 {
                            continue;
                        }
                        let seen = covered
                            .as_ref()
                            .map_or(1.0, |c| 1.0 - c[y * layer.width + x])
                            / 255.0;
                        let c = [0, 1, 2, 3].map(|k| f32::from(pixel[k]) * seen);
                        let l = &mut luma[(row * 2 + dy) * width + layer.x + x];
                        *l = byte(f32::from(*l) * (1.0 - c[3]) + 16.0 * c[3] + 219.0 * brightness(&c));
                        for k in 0..4 {
                            sum[k] += c[k] * 0.25;
                        }
                    }
                }
                if sum[3] <= 0.0 {
                    continue;
                }
                let y = brightness(&sum);
                let i = row * (width / 2) + layer.x / 2 + bx;
                u[i] = byte(
                    f32::from(u[i]) * (1.0 - sum[3]) + 128.0 * sum[3] + 224.0 * (sum[2] - y) / 1.8556,
                );
                v[i] = byte(
                    f32::from(v[i]) * (1.0 - sum[3]) + 128.0 * sum[3] + 224.0 * (sum[0] - y) / 1.5748,
                );
            }
        }
    };
    let paint = &paint;
    let luma = &mut luma[top * width..][..layer.height * width];
    let from = top / 2 * (width / 2);
    let rows = from..from + layer.height / 2 * (width / 2);
    let step = pairs * (width / 2);
    std::thread::scope(|scope| {
        let mut bands = luma
            .chunks_mut(step * 4)
            .zip(u[rows.clone()].chunks_mut(step).zip(v[rows].chunks_mut(step)))
            .enumerate();
        let own = bands.next();
        for (band, (luma, (u, v))) in bands {
            scope.spawn(move || paint(band, luma, u, v));
        }
        if let Some((band, (luma, (u, v)))) = own {
            paint(band, luma, u, v);
        }
    });
}

/// Primer píxel con opacidad de la fila y el siguiente al último (vacía: `(ancho, 0)`).
fn painted(row: &[u8]) -> (usize, usize) {
    let opaque = |p: &[u8]| p[3] != 0;
    match row.chunks_exact(4).position(opaque) {
        Some(first) => (
            first,
            row.len() / 4 - row.chunks_exact(4).rev().position(opaque).unwrap_or(0),
        ),
        None => (row.len() / 4, 0),
    }
}

fn brightness(c: &[f32; 4]) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un cuadro liso con ese color (R, G, B de 0 a 1).
    fn plain(width: usize, height: usize, rgb: [f32; 3]) -> Vec<u8> {
        let y = brightness(&[rgb[0], rgb[1], rgb[2], 1.0]);
        let mut frame = vec![(16.0 + 219.0 * y).round() as u8; width * height];
        frame.extend(vec![
            (128.0 + 224.0 * (rgb[2] - y) / 1.8556).round() as u8;
            width * height / 4
        ]);
        frame.extend(vec![
            (128.0 + 224.0 * (rgb[0] - y) / 1.5748).round() as u8;
            width * height / 4
        ]);
        frame
    }

    fn message(seconds: f64, layers: &[(u32, [u32; 4], Vec<u8>)]) -> Vec<u8> {
        let mut out = seconds.to_le_bytes().to_vec();
        out.extend((layers.len() as u32).to_le_bytes());
        for (under, rect, _) in layers {
            out.extend(under.to_le_bytes());
            rect.iter().for_each(|v| out.extend(v.to_le_bytes()));
        }
        layers.iter().for_each(|(_, _, pixels)| out.extend(pixels));
        out
    }

    const GREEN: [f32; 3] = [0.25, 0.4, 0.1];

    fn grass() -> Grass {
        Grass {
            colors: vec![GrassColor {
                rgb: GREEN,
                threshold: 0.12,
                smoothing: 0.08,
            }],
            blur: 1.0,
            resolution: 0.33,
        }
    }

    #[test]
    fn opaco_reemplaza_y_transparente_no_toca() {
        let mut frame = plain(8, 8, [0.5; 3]);
        let before = frame.clone();
        // Blanco opaco en los 2×2 de la esquina de abajo a la izquierda; el resto del trozo, vacío.
        let mut pixels = vec![0u8; 4 * 4 * 4];
        for (x, y) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            pixels[(y * 4 + x) * 4..][..4].fill(255);
        }
        let bytes = message(1.5, &[(0, [0, 0, 4, 4], pixels)]);
        let (seconds, layers) = parse(&bytes).unwrap();
        assert_eq!(seconds, 1.5);
        compose(&mut frame, 8, 8, &layers, &Grass::default()).unwrap();
        for y in 0..8 {
            for x in 0..8 {
                let painted = x < 2 && y >= 6;
                assert_eq!(
                    frame[y * 8 + x],
                    if painted { 235 } else { before[y * 8 + x] },
                    "{x},{y}"
                );
            }
        }
        assert_eq!(frame[64..], before[64..]);
    }

    #[test]
    fn mezcla_segun_la_opacidad() {
        let mut frame = plain(4, 4, [0.0; 3]);
        // Rojo al 50 %, ya multiplicado por su opacidad.
        let pixels = [128u8, 0, 0, 128].repeat(16);
        compose(
            &mut frame,
            4,
            4,
            &[Layer {
                under: false,
                x: 0,
                bottom: 0,
                width: 4,
                height: 4,
                rgba: &pixels,
            }],
            &grass(),
        )
        .unwrap();
        let expected = plain(4, 4, [128.0 / 255.0, 0.0, 0.0]);
        for (a, b) in frame.iter().zip(&expected) {
            assert!(a.abs_diff(*b) <= 1, "{a} {b}");
        }
    }

    #[test]
    fn los_jugadores_tapan_solo_lo_que_va_debajo() {
        // Mitad izquierda césped, mitad derecha un jugador rojo.
        let (w, h) = (32, 16);
        let mut frame = plain(w, h, GREEN);
        let red = plain(w, h, [0.8, 0.1, 0.1]);
        for y in 0..h {
            frame[y * w + w / 2..(y + 1) * w].copy_from_slice(&red[y * w + w / 2..(y + 1) * w]);
        }
        for plane in 0..2 {
            for y in 0..h / 2 {
                let row = w * h + plane * w * h / 4 + y * w / 2;
                frame[row + w / 4..row + w / 2].copy_from_slice(&red[row + w / 4..row + w / 2]);
            }
        }
        let white = vec![255u8; w * h * 4];
        let layer = |under| Layer {
            under,
            x: 0,
            bottom: 0,
            width: w,
            height: h,
            rgba: &white,
        };
        let mut under = frame.clone();
        compose(&mut under, w, h, &[layer(true)], &grass()).unwrap();
        assert_eq!(under[8 * w + 4], 235);
        assert_eq!(under[8 * w + 28], frame[8 * w + 28]);
        let mut over = frame.clone();
        compose(&mut over, w, h, &[layer(false)], &grass()).unwrap();
        assert_eq!(over[8 * w + 28], 235);
        // Sin colores de césped no hay recorte.
        let mut free = frame.clone();
        compose(&mut free, w, h, &[layer(true)], &Grass::default()).unwrap();
        assert_eq!(free[8 * w + 28], 235);
    }

    #[test]
    fn la_mascara_reducida_de_un_video_grande_recorta_igual() {
        let (w, h) = (1920, 16);
        let mut frame = plain(w, h, GREEN);
        frame[..w * h].fill(200);
        for y in 0..h {
            frame[y * w..y * w + w / 2].copy_from_slice(&plain(w, 2, GREEN)[..w / 2]);
        }
        let white = vec![255u8; w * h * 4];
        let before = frame.clone();
        compose(
            &mut frame,
            w,
            h,
            &[Layer {
                under: true,
                x: 0,
                bottom: 0,
                width: w,
                height: h,
                rgba: &white,
            }],
            &grass(),
        )
        .unwrap();
        assert_eq!(frame[8 * w + 100], 235);
        assert_eq!(frame[8 * w + 1800], before[8 * w + 1800]);
    }

    #[test]
    fn repartir_la_mascara_entre_hilos_no_cambia_la_imagen() {
        let (width, height) = (320, 180);
        // Césped con manchas de otro color (los jugadores), en todo el cuadro.
        let mut video = plain(width, height, [0.2, 0.5, 0.15]);
        for (i, value) in video.iter_mut().enumerate() {
            if (i / 7 + i / (width * 5)) % 4 == 0 {
                *value = value.wrapping_add((i % 90) as u8);
            }
        }
        let rgba: Vec<u8> = (0..300 * 150).flat_map(|i| if i % 11 == 0 { [0; 4] } else { [90, 40, 10, 160] }).collect();
        let layer = Layer { under: true, x: 10, bottom: 12, width: 300, height: 150, rgba: &rgba };
        for resolution in [1.0, 0.33] {
            for blur in [1.0, 1.5] {
                let grass = Grass { blur, resolution, ..grass() };
                let painted = |workers: usize| {
                    let mut frame = video.clone();
                    blend(&mut frame, width, height, &layer, &grass, workers);
                    frame
                };
                let single = painted(1);
                assert_ne!(single, video);
                for workers in [2, 3, 4, 200] {
                    assert!(painted(workers) == single, "con {workers} hilos cambia la imagen");
                }
            }
        }
    }

    /// La cuenta directa, punto por punto: la referencia de `RowSums`.
    impl Mask<'_> {
        fn at(&mut self, x: isize, y: isize) -> f32 {
            self.texel(x.clamp(0, self.width as isize - 1) as usize, y.clamp(0, self.height as isize - 1) as usize)
        }

        /// Entre los cuatro puntos más cercanos, como la textura de la máscara.
        fn sample(&mut self, x: f32, y: f32) -> f32 {
            let (fx, fy) = (x.floor(), y.floor());
            let (tx, ty) = (x - fx, y - fy);
            let (ix, iy) = (fx as isize, fy as isize);
            let a = self.at(ix, iy);
            if tx < 1e-4 && ty < 1e-4 {
                return a;
            }
            let (b, c, d) = (
                self.at(ix + 1, iy),
                self.at(ix, iy + 1),
                self.at(ix + 1, iy + 1),
            );
            lerp(lerp(a, b, tx), lerp(c, d, tx), ty)
        }

        /// Cuánto tapa el video al dibujo en ese píxel.
        fn covered(&mut self, x: usize, y: usize) -> f32 {
            let same = self.width == self.picture.width && self.height == self.picture.height;
            let (mx, my) = if same {
                (x as f32, y as f32)
            } else {
                (
                    (x as f32 + 0.5) * self.width as f32 / self.picture.width as f32 - 0.5,
                    (y as f32 + 0.5) * self.height as f32 / self.picture.height as f32 - 0.5,
                )
            };
            let r = self.grass.blur.max(0.0);
            if same && r.fract() == 0.0 {
                // Lo normal: cada muestra cae justo en un punto de la máscara.
                let (x, y, r) = (x as isize, y as isize, r as isize);
                let mut row =
                    |y: isize| self.at(x - r, y) + 2.0 * self.at(x, y) + self.at(x + r, y);
                return (row(y - r) + 2.0 * row(y) + row(y + r)) / 16.0;
            }
            let mut sum = 0.0;
            for (dy, wy) in [(-r, 1.0), (0.0, 2.0), (r, 1.0)] {
                for (dx, wx) in [(-r, 1.0), (0.0, 2.0), (r, 1.0)] {
                    sum += wx * wy * self.sample(mx + dx, my + dy);
                }
            }
            sum / 16.0
        }
    }

    #[test]
    fn las_sumas_guardadas_dan_lo_mismo_que_la_cuenta_directa() {
        for (width, height) in [(1280, 720), (1920, 1080)] {
            let mut video = plain(width, height, [0.2, 0.5, 0.15]);
            for (i, value) in video.iter_mut().enumerate() {
                *value = value.wrapping_add((i * 7919 % 61) as u8);
            }
            let picture = |video: &'static [u8]| Picture {
                luma: &video[..width * height],
                u: &video[width * height..width * height * 5 / 4],
                v: &video[width * height * 5 / 4..],
                width,
                height,
            };
            let video: &'static [u8] = video.leak();
            for blur in [0.0, 1.0, 1.5, 3.0] {
                let grass = Grass { blur, resolution: 0.33, ..grass() };
                // Esquinas y centro: en los bordes las lecturas se repiten.
                for (left, top) in [(0, 0), (width - 60, height - 40), (400, 300)] {
                    let zone = (left, top, 60, 40);
                    let (mut direct, mut mask) = (Mask::new(picture(video), &grass, zone), Mask::new(picture(video), &grass, zone));
                    let mut sums = RowSums::new(&mask, left, 60);
                    for y in top..top + 40 {
                        let down = mask.taps_down(y);
                        for x in 0..60 {
                            let (a, b) = (direct.covered(left + x, y), sums.covered(&mut mask, x, &down));
                            assert!((a - b).abs() < 2e-3, "{width}: {x},{y} desenfoque {blur}: {a} y {b}");
                        }
                    }
                }
            }
        }
    }

    /// Una zona de media cancha a 1080p: `cargo test -p frame-compose -- --ignored --nocapture tarda`.
    #[test]
    #[ignore = "mide tiempos"]
    fn cuanto_tarda_una_zona_grande() {
        let (width, height) = (1920, 1080);
        let video = plain(width, height, [0.2, 0.5, 0.15]);
        let rgba = [90u8, 40, 10, 160].repeat(1600 * 700);
        let layer = Layer { under: true, x: 100, bottom: 100, width: 1600, height: 700, rgba: &rgba };
        let grass = Grass { blur: 1.0, resolution: 0.33, ..grass() };
        for workers in [1, 4] {
            let mut frame = video.clone();
            let start = std::time::Instant::now();
            for _ in 0..3 {
                blend(&mut frame, width, height, &layer, &grass, workers);
            }
            println!("{workers} hilos: {:.0} ms por cuadro", start.elapsed().as_secs_f64() * 1000.0 / 3.0);
        }
    }

    #[test]
    fn pinta_en_paralelo_y_entrega_en_orden() {
        use std::time::Duration;
        let mut seen = Vec::new();
        // El primero de cada tanda tarda más: aun así sale antes.
        let paint = |i: usize, frame: &mut Vec<u8>| {
            std::thread::sleep(Duration::from_millis(if i % 3 == 0 { 8 } else { 1 }));
            frame.push(100 + i as u8);
            Ok(())
        };
        let write = |i: usize, frame: Vec<u8>| {
            seen.push((i, frame));
            Ok(())
        };
        paint_in_order(20, 3, |i| Ok(vec![i as u8]), paint, write).unwrap();
        assert_eq!(
            seen,
            (0..20)
                .map(|i| (i, vec![i as u8, 100 + i as u8]))
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn un_error_corta_sin_colgarse() {
        let ok = |_: usize, _: &mut Vec<u8>| Ok(());
        let fail = |at: usize| {
            move |i: usize| {
                if i == at {
                    Err(format!("falla {i}"))
                } else {
                    Ok(vec![0u8])
                }
            }
        };
        assert_eq!(
            paint_in_order(500, 4, fail(7), ok, |_, _| Ok(())),
            Err("falla 7".into())
        );
        let paint = |i: usize, _: &mut Vec<u8>| {
            if i == 9 {
                Err("pintar".to_string())
            } else {
                Ok(())
            }
        };
        assert_eq!(
            paint_in_order(500, 4, |_| Ok(vec![]), paint, |_, _| Ok(())),
            Err("pintar".into())
        );
        let write = |i: usize, _: Vec<u8>| {
            if i == 5 {
                Err("escribir".to_string())
            } else {
                Ok(())
            }
        };
        assert_eq!(
            paint_in_order(500, 4, |_| Ok(vec![]), ok, write),
            Err("escribir".into())
        );
    }

    #[test]
    fn rechaza_mensajes_y_trozos_que_no_cuadran() {
        let good = message(0.0, &[(1, [0, 0, 2, 2], vec![0; 16])]);
        assert!(parse(&good).is_ok());
        assert!(parse(&good[..good.len() - 1]).is_err());
        assert!(parse(&[good.clone(), vec![0]].concat()).is_err());
        assert!(parse(&message(f64::NAN, &[])).is_err());
        assert!(parse(&message(0.0, &[(0, [0, 0, u32::MAX, u32::MAX], vec![])])).is_err());
        let mut frame = plain(4, 4, GREEN);
        let pixels = vec![0u8; 16];
        for (x, bottom) in [(4, 0), (0, 4), (1, 0)] {
            assert!(
                compose(
                    &mut frame,
                    4,
                    4,
                    &[Layer {
                        under: false,
                        x,
                        bottom,
                        width: 2,
                        height: 2,
                        rgba: &pixels
                    }],
                    &grass()
                )
                .is_err()
            );
        }
        assert!(compose(&mut frame, 4, 2, &[], &grass()).is_err());
    }
}
