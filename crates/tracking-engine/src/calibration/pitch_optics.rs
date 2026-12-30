//! Como se ve la cancha en un cuadro ya calibrado. La homografia sola da la imagen de una camara
//! perfecta sobre un cesped plano; la lente y el bombeo la llevan a lo que muestra el video.

use super::homography::{fit_homography, multiply_3x3};
use super::line_alignment::invert;
use super::{
    Correspondence, FieldMarks, FieldPointMeters, FootballFieldGeometry, GroundSurface, Homography,
    ImageSize, Lens, ShotOptics, VideoPointPixels,
};

/// Lente y cesped con los que se lee la homografia de un cuadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PitchOptics {
    pub lens: Lens,
    /// `None` si la calibracion no midio el bombeo del cesped.
    pub surface: Option<GroundSurface>,
}

impl PitchOptics {
    /// Una camara perfecta sobre un cesped plano.
    pub fn plain(video: ImageSize) -> Self {
        Self {
            lens: Lens::new(0.0, video),
            surface: None,
        }
    }

    pub fn of_shot(shot: &ShotOptics, geometry: &FootballFieldGeometry, video: ImageSize) -> Self {
        Self {
            lens: Lens::with_terms(shot.k, shot.k2, video),
            surface: Some(GroundSurface::new(shot.center, shot.crown, geometry)),
        }
    }

    fn flatten(&self, field: FieldPointMeters) -> FieldPointMeters {
        let Some(surface) = self.surface else {
            return field;
        };
        let [x, y] = surface.flatten([field.x, field.y]);
        FieldPointMeters { x, y }
    }

    /// Donde se ve en el video un punto de la cancha que esta delante de la camara.
    pub fn seen(&self, homography: &[f64; 9], field: FieldPointMeters) -> Option<VideoPointPixels> {
        let homography = Homography {
            field_to_video: *homography,
        };
        let ideal = homography.project(self.flatten(field)).ok()?;
        Some(self.lens.distort(ideal))
    }

    /// Las marcas que se ven en el cuadro: cada punto en la cancha y en el video.
    pub fn visible_marks(
        &self,
        homography: &[f64; 9],
        geometry: &FootballFieldGeometry,
        video: ImageSize,
    ) -> Vec<Correspondence> {
        let (width, height) = (f64::from(video.width), f64::from(video.height));
        let Some(to_field) = invert(*homography) else {
            return Vec::new();
        };
        // El cesped que se ve abajo en la imagen esta delante de la camara: lo demas, tambien si
        // su profundidad tiene el mismo signo.
        let depth = |p: FieldPointMeters| {
            homography[6] * p.x + homography[7] * p.y + homography[8]
        };
        let bottom = self.lens.undistort(VideoPointPixels {
            x: width / 2.0,
            y: height,
        });
        let front = to_field[6] * bottom.x + to_field[7] * bottom.y + to_field[8];
        let marks = FieldMarks::new(geometry);
        let mut points = Vec::new();
        for mark in &marks.marks {
            let steps = (mark.length() / 2.0).ceil() as usize;
            for step in 0..=steps {
                let ([x, y], _) = mark.at(step as f64 / steps as f64);
                let field_m = FieldPointMeters { x, y };
                if depth(self.flatten(field_m)) * front <= 0.0 {
                    continue;
                }
                let Some(video_px) = self.seen(homography, field_m) else {
                    continue;
                };
                if (0.0..width).contains(&video_px.x) && (0.0..height).contains(&video_px.y) {
                    points.push(Correspondence {
                        field_m,
                        video_px,
                        confidence: 1.0,
                    });
                }
            }
        }
        points
    }

    /// La homografia que pone cada punto de la cancha donde se ve.
    pub fn fit(&self, seen: &[Correspondence]) -> Option<[f64; 9]> {
        if seen.len() < 4 {
            return None;
        }
        let ideal: Vec<Correspondence> = seen
            .iter()
            .map(|point| Correspondence {
                field_m: self.flatten(point.field_m),
                video_px: self.lens.undistort(point.video_px),
                confidence: point.confidence,
            })
            .collect();
        Some(fit_homography(&ideal).ok()?.0.field_to_video)
    }

    /// Cuanto se separan en el video esos puntos y la cancha, en promedio (px).
    pub fn gap_px(&self, homography: &[f64; 9], seen: &[Correspondence]) -> Option<f64> {
        let gaps: Vec<f64> = seen
            .iter()
            .filter_map(|point| {
                let place = self.seen(homography, point.field_m)?;
                Some((place.x - point.video_px.x).hypot(place.y - point.video_px.y))
            })
            .collect();
        (!gaps.is_empty()).then(|| gaps.iter().sum::<f64>() / gaps.len() as f64)
    }
}

/// Lo que separa dos canchas del mismo cuadro, para repartir una correccion entre los vecinos.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PitchShift {
    /// En medios anchos desde el centro del video: ahi es casi la identidad.
    matrix: [f64; 9],
    to_unit: [f64; 9],
    from_unit: [f64; 9],
}

impl PitchShift {
    pub fn between(from: &[f64; 9], to: &[f64; 9], video: ImageSize) -> Option<Self> {
        let (x, y) = (f64::from(video.width) / 2.0, f64::from(video.height) / 2.0);
        let to_unit = [1.0 / x, 0.0, -1.0, 0.0, 1.0 / x, -y / x, 0.0, 0.0, 1.0];
        let from_unit = [x, 0.0, x, 0.0, x, y, 0.0, 0.0, 1.0];
        let shift = multiply_3x3(*to, invert(*from)?);
        let matrix = multiply_3x3(multiply_3x3(to_unit, shift), from_unit);
        let matrix = matrix.map(|value| value / matrix[8]);
        matrix.iter().all(|value| value.is_finite()).then_some(Self {
            matrix,
            to_unit,
            from_unit,
        })
    }

    /// La cancha corregida solo en parte: nada con 0, del todo con 1.
    pub fn apply(&self, homography: &[f64; 9], part: f64) -> [f64; 9] {
        let shift = std::array::from_fn(|i| {
            let still = if i % 4 == 0 { 1.0 } else { 0.0 };
            still + part * (self.matrix[i] - still)
        });
        let moved = multiply_3x3(shift, multiply_3x3(self.to_unit, *homography));
        let result = multiply_3x3(self.from_unit, moved);
        // La misma escala que tenia: con ella se sabe que queda detras de la camara.
        let scale = homography[8] / result[8];
        if scale.is_finite() { result.map(|value| value * scale) } else { result }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::calibration::paint::tests::{VIDEO, marks, optics};
    use crate::calibration::shot_camera::{View, level_pose};

    #[test]
    fn lleva_una_cancha_de_una_calibracion_a_otra() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let (marks, shot) = (marks(), optics());
        let pose = level_pose(shot.center, [88.0, 34.0], 2.3);
        let view = View::new(&marks, VIDEO, shot, pose);
        let here = PitchOptics::of_shot(&shot, &geometry, VIDEO);
        let homography = view.homography();
        let seen = here.visible_marks(&homography, &geometry, VIDEO);
        assert!(seen.len() > 60, "{}", seen.len());
        for point in &seen {
            let [x, y] = view.project([point.field_m.x, point.field_m.y]).unwrap();
            assert!((x - point.video_px.x).hypot(y - point.video_px.y) < 0.01);
        }
        // Con su propia lente vuelve igual; con otra, lo mas parecido posible.
        let same = here.fit(&seen).unwrap();
        assert!(here.gap_px(&same, &seen).unwrap() < 1.0e-3);
        let plain = PitchOptics::plain(VIDEO);
        let other = plain.fit(&seen).unwrap();
        let gap = plain.gap_px(&other, &seen).unwrap();
        assert!((0.05..4.0).contains(&gap), "{gap}");
        assert!(plain.gap_px(&homography, &seen).unwrap() > gap);
        assert!(plain.fit(&seen[..3]).is_none());
    }

    /// Los mismos numeros estan en `pitch-optics.spec.ts`: la pantalla dibuja lo que aqui se mide.
    #[test]
    fn coincide_con_lo_que_dibuja_la_pantalla() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let homography = [
            11.9025206904,
            -8.0120421382,
            299.5279593945,
            0.191513531,
            0.7566983195,
            183.867964132,
            -0.0017396397,
            -0.0079076706,
            1.0,
        ];
        let shot = ShotOptics {
            center: [51.003, 109.594, -20.31],
            k: -0.0412,
            k2: 0.0035,
            principal: [0.0153, -0.0383],
            crown: [0.0753, 0.1037],
        };
        let here = PitchOptics::of_shot(&shot, &geometry, VIDEO);
        for ([x, y], [u, v]) in [
            ([20.0, 5.0], [537.147386, 207.827660]),
            ([52.5, 34.0], [1024.614598, 343.061554]),
            ([2.0, 13.84], [232.250272, 218.534096]),
            ([50.0, 67.0], [938.599453, 644.936067]),
        ] {
            let seen = here.seen(&homography, FieldPointMeters { x, y }).unwrap();
            assert!((seen.x - u).hypot(seen.y - v) < 1.0e-4, "{seen:?}");
        }
    }

    #[test]
    fn reparte_una_correccion_sin_saltos() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let (marks, shot) = (marks(), optics());
        let pose = level_pose(shot.center, [88.0, 34.0], 2.3);
        let here = PitchOptics::of_shot(&shot, &geometry, VIDEO);
        let place = |pose| View::new(&marks, VIDEO, shot, pose).homography();
        let (old, new) = (place(pose), place(pose.moved([0.004, -0.006, 0.001, 0.01])));
        let shift = PitchShift::between(&old, &new, VIDEO).unwrap();
        let seen = here.visible_marks(&new, &geometry, VIDEO);
        let gap = |part| here.gap_px(&shift.apply(&old, part), &seen).unwrap();
        let whole = gap(0.0);
        assert!((5.0..25.0).contains(&whole), "{whole}");
        assert!(gap(1.0) < 1.0e-6);
        for part in [0.25, 0.5, 0.75] {
            assert!((gap(part) - (1.0 - part) * whole).abs() < 0.02 * whole);
        }
        // Dos canchas iguales no mueven nada.
        let none = PitchShift::between(&old, &old, VIDEO).unwrap().apply(&old, 1.0);
        assert!(old.iter().zip(none).all(|(a, b)| (a - b).abs() < 1.0e-9 * a.abs().max(1.0)));
    }

    /// Mirando a una esquina, la otra punta de la cancha queda a la espalda de la camara: su
    /// proyeccion cae dentro de la imagen, pero no se ve.
    #[test]
    fn no_cuenta_lo_que_queda_detras_de_la_camara() {
        let geometry = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let marks = marks();
        let mut shot = optics();
        shot.center = [52.0, 74.0, -12.0];
        let pose = level_pose(shot.center, [104.0, 66.0], 1.2);
        let view = View::new(&marks, VIDEO, shot, pose);
        let here = PitchOptics::of_shot(&shot, &geometry, VIDEO);
        let seen = here.visible_marks(&view.homography(), &geometry, VIDEO);
        assert!(seen.len() > 20);
        assert!(seen.iter().all(|point| point.field_m.x > 52.0), "{seen:?}");
    }
}
