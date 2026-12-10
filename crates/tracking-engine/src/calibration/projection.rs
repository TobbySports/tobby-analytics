use super::{ImageSize, VideoPointPixels};

/// Recorta un segmento al rectangulo de pixeles del video con Liang-Barsky.
/// Nunca devuelve coordenadas fuera de la textura, aunque la homografia
/// proyecte partes lejanas de la cancha por fuera del cuadro.
pub fn clip_segment_to_image(
    start: VideoPointPixels,
    end: VideoPointPixels,
    image: ImageSize,
) -> Option<(VideoPointPixels, VideoPointPixels)> {
    if ![start.x, start.y, end.x, end.y]
        .into_iter()
        .all(f64::is_finite)
    {
        return None;
    }
    let max_x = f64::from(image.width.saturating_sub(1));
    let max_y = f64::from(image.height.saturating_sub(1));
    let dx = end.x - start.x;
    let dy = end.y - start.y;
    let mut lower = 0.0_f64;
    let mut upper = 1.0_f64;
    for (p, q) in [
        (-dx, start.x),
        (dx, max_x - start.x),
        (-dy, start.y),
        (dy, max_y - start.y),
    ] {
        if p.abs() < 1.0e-12 {
            if q < 0.0 {
                return None;
            }
            continue;
        }
        let ratio = q / p;
        if p < 0.0 {
            lower = lower.max(ratio);
        } else {
            upper = upper.min(ratio);
        }
        if lower > upper {
            return None;
        }
    }
    Some((
        VideoPointPixels {
            x: start.x + lower * dx,
            y: start.y + lower * dy,
        },
        VideoPointPixels {
            x: start.x + upper * dx,
            y: start.y + upper * dy,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::clip_segment_to_image;
    use crate::calibration::{ImageSize, VideoPointPixels};

    #[test]
    fn clips_a_projected_line_to_the_video_texture() {
        let clipped = clip_segment_to_image(
            VideoPointPixels { x: -100.0, y: 50.0 },
            VideoPointPixels { x: 300.0, y: 50.0 },
            ImageSize::new(200, 100).unwrap(),
        )
        .unwrap();
        assert_eq!(clipped.0, VideoPointPixels { x: 0.0, y: 50.0 });
        assert_eq!(clipped.1, VideoPointPixels { x: 199.0, y: 50.0 });
    }

    #[test]
    fn rejects_a_line_that_never_enters_the_video() {
        assert!(
            clip_segment_to_image(
                VideoPointPixels { x: -10.0, y: -20.0 },
                VideoPointPixels { x: -5.0, y: -1.0 },
                ImageSize::new(200, 100).unwrap(),
            )
            .is_none()
        );
    }
}
