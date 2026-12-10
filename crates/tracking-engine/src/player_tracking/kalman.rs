//! Filtro de Kalman de posicion y velocidad para una caja.
//!
//! La medida es (centro x, centro y, ancho/alto, alto). Como el ruido es
//! diagonal por eje (igual que en SORT/ByteTrack), el filtro se separa en
//! cuatro filtros independientes de dos estados [valor, velocidad]: mismo
//! resultado y sin algebra de matrices de 8x8.

use super::geometry::{BoxPx, CameraMotion};

#[derive(Debug, Clone, PartialEq)]
pub struct BoxKalman {
    /// Valor y velocidad por eje (cx, cy, aspecto, alto).
    pub state: [[f64; 2]; 4],
    /// Covarianza 2x2 por eje: [p00, p01, p11].
    pub cov: [[f64; 3]; 4],
    position_weight: f64,
    velocity_weight: f64,
}

const ASPECT_POS: f64 = 1.0e-2;
const ASPECT_VEL: f64 = 1.0e-5;
const ASPECT_MEASUREMENT: f64 = 1.0e-1;

impl BoxKalman {
    pub fn new(b: &BoxPx, position_weight: f64, velocity_weight: f64) -> Self {
        let z = b.to_measurement();
        let h = z[3];
        let pos = [2.0 * position_weight * h, 2.0 * position_weight * h, ASPECT_POS, 2.0 * position_weight * h];
        let vel = [10.0 * velocity_weight * h, 10.0 * velocity_weight * h, ASPECT_VEL, 10.0 * velocity_weight * h];
        let mut state = [[0.0; 2]; 4];
        let mut cov = [[0.0; 3]; 4];
        for k in 0..4 {
            state[k][0] = z[k];
            cov[k] = [pos[k] * pos[k], 0.0, vel[k] * vel[k]];
        }
        Self { state, cov, position_weight, velocity_weight }
    }

    fn height(&self) -> f64 {
        self.state[3][0].max(1.0e-6)
    }

    pub fn predict(&mut self) {
        let h = self.height();
        let wp = self.position_weight * h;
        let wv = self.velocity_weight * h;
        let q_pos = [wp * wp, wp * wp, ASPECT_POS * ASPECT_POS, wp * wp];
        let q_vel = [wv * wv, wv * wv, ASPECT_VEL * ASPECT_VEL, wv * wv];
        for k in 0..4 {
            self.state[k][0] += self.state[k][1];
            let [p00, p01, p11] = self.cov[k];
            self.cov[k] = [p00 + 2.0 * p01 + p11 + q_pos[k], p01 + p11, p11 + q_vel[k]];
        }
    }

    /// Varianza del ruido de medida por eje.
    pub fn measurement_variance(&self) -> [f64; 4] {
        let wp = self.position_weight * self.height();
        [wp * wp, wp * wp, ASPECT_MEASUREMENT * ASPECT_MEASUREMENT, wp * wp]
    }

    pub fn update(&mut self, b: &BoxPx) {
        let z = b.to_measurement();
        let r = self.measurement_variance();
        for k in 0..4 {
            let [p00, p01, p11] = self.cov[k];
            let s = p00 + r[k];
            let (k0, k1) = (p00 / s, p01 / s);
            let y = z[k] - self.state[k][0];
            self.state[k][0] += k0 * y;
            self.state[k][1] += k1 * y;
            self.cov[k] = [(1.0 - k0) * p00, (1.0 - k0) * p01, p11 - k1 * p01];
        }
    }

    /// Aplica el movimiento de camara (cuadro anterior -> actual) al estado.
    pub fn apply_camera(&mut self, motion: &CameraMotion) {
        let c = motion.apply_point([self.state[0][0], self.state[1][0]]);
        let v = motion.apply_vector([self.state[0][1], self.state[1][1]]);
        let s = motion.scale();
        self.state[0] = [c[0], v[0]];
        self.state[1] = [c[1], v[1]];
        self.state[3][0] *= s;
        self.state[3][1] *= s;
        for k in [0usize, 1, 3] {
            for value in self.cov[k].iter_mut() {
                *value *= s * s;
            }
        }
    }

    pub fn predicted_box(&self) -> BoxPx {
        BoxPx::from_measurement([self.state[0][0], self.state[1][0], self.state[2][0], self.state[3][0]])
    }

    /// Distancia de Mahalanobis al cuadrado del centro de `b` (solo x, y).
    pub fn center_distance2(&self, b: &BoxPx) -> f64 {
        let z = b.to_measurement();
        let r = self.measurement_variance();
        (0..2)
            .map(|k| {
                let d = z[k] - self.state[k][0];
                d * d / (self.cov[k][0] + r[k]).max(1.0e-9)
            })
            .sum()
    }

    pub fn predicted_height(&self) -> f64 {
        self.height()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sigue_un_movimiento_constante() {
        let mut kf = BoxKalman::new(&BoxPx { x1: 0.0, y1: 0.0, x2: 20.0, y2: 60.0 }, 1.0 / 20.0, 1.0 / 160.0);
        for t in 1..30 {
            kf.predict();
            let dx = 3.0 * t as f64;
            kf.update(&BoxPx { x1: dx, y1: 0.0, x2: 20.0 + dx, y2: 60.0 });
        }
        kf.predict();
        let b = kf.predicted_box();
        // Tras 30 cuadros a 3 px/cuadro deberia predecir x1 cerca de 90.
        assert!((b.x1 - 90.0).abs() < 2.0, "x1 predicho {}", b.x1);
    }

    #[test]
    fn la_camara_mueve_el_estado() {
        let mut kf = BoxKalman::new(&BoxPx { x1: 100.0, y1: 100.0, x2: 120.0, y2: 160.0 }, 1.0 / 20.0, 1.0 / 160.0);
        kf.apply_camera(&CameraMotion { m: [1.0, 0.0, -10.0, 0.0, 1.0, 0.0] });
        assert!((kf.predicted_box().x1 - 90.0).abs() < 1e-9);
    }
}
