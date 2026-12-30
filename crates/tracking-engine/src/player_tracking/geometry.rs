//! Cajas en pixeles de video y movimiento de camara entre cuadros.

use serde::{Deserialize, Serialize};

/// Caja en pixeles del video original: esquina superior izquierda y inferior derecha.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct BoxPx {
    pub x1: f64,
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
}

impl BoxPx {
    pub fn width(&self) -> f64 {
        (self.x2 - self.x1).max(0.0)
    }
    pub fn height(&self) -> f64 {
        (self.y2 - self.y1).max(0.0)
    }
    pub fn area(&self) -> f64 {
        self.width() * self.height()
    }
    /// Centro abajo: el punto que toca el cesped y se proyecta a la cancha.
    pub fn feet(&self) -> [f64; 2] {
        [(self.x1 + self.x2) * 0.5, self.y2]
    }
    /// Medida del filtro de Kalman: centro x, centro y, ancho/alto y alto.
    pub fn to_measurement(&self) -> [f64; 4] {
        let h = self.height().max(1.0e-6);
        [
            (self.x1 + self.x2) * 0.5,
            (self.y1 + self.y2) * 0.5,
            self.width() / h,
            h,
        ]
    }
    pub fn from_measurement(z: [f64; 4]) -> Self {
        let w = z[2] * z[3];
        Self {
            x1: z[0] - w * 0.5,
            y1: z[1] - z[3] * 0.5,
            x2: z[0] + w * 0.5,
            y2: z[1] + z[3] * 0.5,
        }
    }
    pub fn iou(&self, other: &BoxPx) -> f64 {
        let w = (self.x2.min(other.x2) - self.x1.max(other.x1)).max(0.0);
        let h = (self.y2.min(other.y2) - self.y1.max(other.y1)).max(0.0);
        let inter = w * h;
        let union = self.area() + other.area() - inter;
        if union <= 1.0e-9 { 0.0 } else { inter / union }
    }
    pub fn lerp(&self, other: &BoxPx, t: f64) -> BoxPx {
        BoxPx {
            x1: self.x1 + (other.x1 - self.x1) * t,
            y1: self.y1 + (other.y1 - self.y1) * t,
            x2: self.x2 + (other.x2 - self.x2) * t,
            y2: self.y2 + (other.y2 - self.y2) * t,
        }
    }
}

/// Movimiento de camara del cuadro anterior al actual: afin de similitud
/// `[a, b, tx; c, d, ty]` (transformacion afin) en pixeles.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CameraMotion {
    pub m: [f64; 6],
}

impl Default for CameraMotion {
    fn default() -> Self {
        Self::IDENTITY
    }
}

impl CameraMotion {
    pub const IDENTITY: CameraMotion = CameraMotion {
        m: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
    };

    pub fn apply_point(&self, p: [f64; 2]) -> [f64; 2] {
        let m = self.m;
        [
            m[0] * p[0] + m[1] * p[1] + m[2],
            m[3] * p[0] + m[4] * p[1] + m[5],
        ]
    }
    pub fn apply_vector(&self, v: [f64; 2]) -> [f64; 2] {
        let m = self.m;
        [m[0] * v[0] + m[1] * v[1], m[3] * v[0] + m[4] * v[1]]
    }
    /// Factor de escala (zoom) de la parte lineal.
    pub fn scale(&self) -> f64 {
        let m = self.m;
        (m[0] * m[4] - m[1] * m[3]).abs().sqrt()
    }
    /// Composicion: primero `self`, despues `next`.
    pub fn then(&self, next: &CameraMotion) -> CameraMotion {
        let a = self.m;
        let b = next.m;
        CameraMotion {
            m: [
                b[0] * a[0] + b[1] * a[3],
                b[0] * a[1] + b[1] * a[4],
                b[0] * a[2] + b[1] * a[5] + b[2],
                b[3] * a[0] + b[4] * a[3],
                b[3] * a[1] + b[4] * a[4],
                b[3] * a[2] + b[4] * a[5] + b[5],
            ],
        }
    }
    pub fn inverse(&self) -> Option<CameraMotion> {
        let m = self.m;
        let det = m[0] * m[4] - m[1] * m[3];
        // Con mucho zoom acumulado la escala de un partido se hace minúscula, pero sigue sirviendo.
        if !det.is_normal() {
            return None;
        }
        let (a, b, c, d) = (m[4] / det, -m[1] / det, -m[3] / det, m[0] / det);
        Some(CameraMotion {
            m: [a, b, -(a * m[2] + b * m[5]), c, d, -(c * m[2] + d * m[5])],
        })
    }
}

/// Movimiento acumulado: `cumulative[t]` lleva coordenadas del cuadro 0 al cuadro `t`.
pub fn accumulate(motions: &[CameraMotion]) -> Vec<CameraMotion> {
    let mut out = Vec::with_capacity(motions.len());
    let mut acc = CameraMotion::IDENTITY;
    for (i, m) in motions.iter().enumerate() {
        if i > 0 {
            acc = acc.then(m);
        }
        out.push(acc);
    }
    out
}

/// Lleva un punto del cuadro `from` al cuadro `to` usando el movimiento acumulado.
pub fn transfer(cumulative: &[CameraMotion], from: usize, to: usize, p: [f64; 2]) -> [f64; 2] {
    match cumulative[from].inverse() {
        Some(inv) => cumulative[to].apply_point(inv.apply_point(p)),
        None => p,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iou_de_cajas_iguales_y_disjuntas() {
        let a = BoxPx {
            x1: 0.0,
            y1: 0.0,
            x2: 10.0,
            y2: 20.0,
        };
        let b = BoxPx {
            x1: 100.0,
            y1: 0.0,
            x2: 110.0,
            y2: 20.0,
        };
        assert!((a.iou(&a) - 1.0).abs() < 1e-12);
        assert_eq!(a.iou(&b), 0.0);
        let c = BoxPx {
            x1: 5.0,
            y1: 0.0,
            x2: 15.0,
            y2: 20.0,
        };
        assert!((a.iou(&c) - 100.0 / 300.0).abs() < 1e-12);
    }

    #[test]
    fn medida_ida_y_vuelta() {
        let a = BoxPx {
            x1: 10.0,
            y1: 20.0,
            x2: 30.0,
            y2: 80.0,
        };
        let b = BoxPx::from_measurement(a.to_measurement());
        assert!((a.x1 - b.x1).abs() < 1e-9 && (a.y2 - b.y2).abs() < 1e-9);
    }

    #[test]
    fn composicion_e_inversa_del_movimiento() {
        let pan = CameraMotion {
            m: [1.0, 0.0, -5.0, 0.0, 1.0, 2.0],
        };
        let zoom = CameraMotion {
            m: [1.1, 0.0, 0.0, 0.0, 1.1, 0.0],
        };
        let acc = accumulate(&[CameraMotion::IDENTITY, pan, zoom]);
        let p = [100.0, 50.0];
        let q = transfer(&acc, 0, 2, p);
        assert!((q[0] - 1.1 * 95.0).abs() < 1e-9 && (q[1] - 1.1 * 52.0).abs() < 1e-9);
        let back = transfer(&acc, 2, 0, q);
        assert!((back[0] - p[0]).abs() < 1e-9 && (back[1] - p[1]).abs() < 1e-9);
    }
}
