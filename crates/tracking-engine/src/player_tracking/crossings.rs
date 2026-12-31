//! Revision de los cruces entre companeros, cuando ya se recorrio todo el tramo.
//!
//! El seguimiento cuadro a cuadro decide en pleno cruce, y entre dos camisetas iguales el
//! color no ayuda: a veces los numeros salen cambiados. Aqui se vuelve a mirar cada cruce
//! con lo que se vio limpio antes y despues: hacia donde iba cada uno, a que velocidad y
//! donde aparecio. Si la otra asignacion explica mucho mejor el movimiento, los dos se
//! intercambian desde el cruce (una sola vez por cruce). Si no esta claro, no se toca nada.
//!
//! Las posiciones van en pixeles con la camara compensada y el alto del jugador (1,8 m) como
//! regla: en metros de cancha se estropeaba un cruce bueno. Tampoco se marcan los dudosos para
//! revisar: en cinco partidos nuevos salian unos 7 por minuto y casi todos estaban bien.

use std::collections::{BTreeMap, HashMap};

use super::appearance;
use super::geometry::{BoxPx, CameraMotion};
use super::offline::{pair_mut, to_world, TeamColors};
use super::online::Tracklet;

/// IoU a partir del cual dos jugadores se estan cruzando.
const CROSSING_IOU: f64 = 0.05;
/// Dos contactos separados por menos de esto (segundos) son el mismo cruce.
const CROSSING_GAP_SECONDS: f64 = 0.4;
/// Cuanto se mira a cada lado del cruce.
const WINDOW_SECONDS: f64 = 0.9;
/// Posiciones limpias que hacen falta a cada lado, por jugador.
const MIN_CLEAN: usize = 4;
/// Hueco maximo que se cubre en linea recta para saber si dos jugadores se tocan.
const HIDDEN_SECONDS: f64 = 1.0;
/// Cuanto mejor (en log-verosimilitud) tiene que ser la otra asignacion para creerla.
const SWAP_MARGIN: f64 = 2.0;
/// Alto de un jugador, en metros.
const PLAYER_METERS: f64 = 1.8;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CrossingReview {
    /// Cruces con posiciones limpias a los dos lados.
    pub checked: usize,
    pub swapped: usize,
}

#[derive(Debug, Clone, Copy)]
struct Crossing {
    a: usize,
    b: usize,
    start: usize,
    end: usize,
    /// El color dice que son del mismo equipo. Sin saberlo no se intercambia: en un partido de
    /// television donde no se distinguian los equipos, el numero de uno pasaba a un rival.
    teammates: bool,
}

/// Lo que hace falta para situar una caja en el tiempo y el espacio.
pub struct Scene<'a> {
    pub cumulative: &'a [CameraMotion],
    /// Cuadros con corte de plano, en orden.
    pub cuts: &'a [usize],
    pub fps: f64,
}

/// Revisa todos los cruces en orden e intercambia los que salieron cambiados.
pub fn review_crossings(tracks: &mut [Tracklet], scene: &Scene, teams: Option<&TeamColors>, referee_vote: f64) -> CrossingReview {
    let crossings = find_crossings(tracks, scene, teams, referee_vote);
    let mut result = CrossingReview::default();
    // Tras un intercambio, lo que era del track `i` lo lleva otro: `owner[i]`.
    let mut owner: Vec<usize> = (0..tracks.len()).collect();
    for crossing in crossings {
        let (a, b) = (owner[crossing.a], owner[crossing.b]);
        let Some(margin) = swap_margin(tracks, a, b, &crossing, scene) else { continue };
        result.checked += 1;
        if margin >= SWAP_MARGIN && crossing.teammates {
            let from = closest_frame(&tracks[a], &tracks[b], &crossing, scene);
            let (one, other) = pair_mut(tracks, a, b);
            swap_from(one, other, from);
            owner.swap(crossing.a, crossing.b);
            result.swapped += 1;
        }
    }
    result
}

/// Caja en el espacio del cuadro 0; si no se vio en `t`, entre las dos vecinas.
fn world_at(track: &Tracklet, t: usize, scene: &Scene) -> Option<BoxPx> {
    if let Some(o) = track.observations.get(&t) {
        return Some(to_world(&o.bbox, scene.cumulative, t, false));
    }
    let (&t0, before) = track.observations.range(..t).next_back()?;
    let (&t1, after) = track.observations.range(t..).next()?;
    if (t1 - t0) as f64 > HIDDEN_SECONDS * scene.fps {
        return None;
    }
    let (p, q) = (to_world(&before.bbox, scene.cumulative, t0, false), to_world(&after.bbox, scene.cumulative, t1, false));
    Some(p.lerp(&q, (t - t0) as f64 / (t1 - t0) as f64))
}

fn find_crossings(tracks: &[Tracklet], scene: &Scene, teams: Option<&TeamColors>, referee_vote: f64) -> Vec<Crossing> {
    // Equipo segun el color medio. Entre rivales manda el color (ya se corto antes).
    let side: Vec<Option<bool>> = tracks.iter().map(|t| teams.and_then(|c| c.side(c.balance(&t.mean_signature())))).collect();
    let player: Vec<bool> = tracks.iter().map(|t| t.referee_vote() < referee_vote).collect();
    let gap = CROSSING_GAP_SECONDS * scene.fps;
    let teammates = |a: usize, b: usize| side[a].is_some() && side[a] == side[b];
    let mut open: HashMap<(usize, usize), (usize, usize)> = HashMap::new();
    let mut out = Vec::new();
    // Tracks vivos en cada momento: se recorren en orden de aparicion.
    let mut order: Vec<usize> = (0..tracks.len()).filter(|&i| player[i]).collect();
    order.sort_by_key(|&i| tracks[i].first_frame());
    let mut next = 0;
    let mut alive: Vec<usize> = Vec::new();
    let mut boxes: Vec<(usize, BoxPx)> = Vec::new();
    for t in 0..scene.cumulative.len() {
        while next < order.len() && tracks[order[next]].first_frame() <= t {
            alive.push(order[next]);
            next += 1;
        }
        alive.retain(|&i| tracks[i].last_observed() >= t);
        boxes.clear();
        boxes.extend(alive.iter().filter_map(|&i| world_at(&tracks[i], t, scene).map(|b| (i, b))));
        for (k, (i, p)) in boxes.iter().enumerate() {
            for (j, q) in &boxes[k + 1..] {
                if matches!((side[*i], side[*j]), (Some(x), Some(y)) if x != y) || p.iou(q) <= CROSSING_IOU {
                    continue;
                }
                let key = (*i.min(j), *i.max(j));
                let span = open.entry(key).or_insert((t, t));
                if (t - span.1) as f64 > gap {
                    out.push(Crossing { a: key.0, b: key.1, start: span.0, end: span.1, teammates: teammates(key.0, key.1) });
                    *span = (t, t);
                }
                span.1 = t;
            }
        }
    }
    out.extend(open.into_iter().map(|((a, b), (start, end))| Crossing { a, b, start, end, teammates: teammates(a, b) }));
    out.sort_by_key(|c| (c.end, c.start, c.a, c.b));
    out
}

/// Posiciones (cuadro, punto) de un track donde nadie lo tapa.
fn clean_feet(tracks: &[Tracklet], near: &[usize], i: usize, from: usize, to: usize) -> Vec<(usize, BoxPx)> {
    tracks[i]
        .observations
        .range(from..to)
        .filter(|(f, own)| near.iter().all(|&j| j == i || tracks[j].observations.get(f).is_none_or(|o| own.bbox.iou(&o.bbox) <= CROSSING_IOU)))
        .map(|(&f, o)| (f, o.bbox))
        .collect()
}

/// Cuanto mejor explica el movimiento que los dos salieran cambiados (positivo = cambiados).
/// `None` si no se vieron limpios a los dos lados o hay un corte de plano por medio.
fn swap_margin(tracks: &[Tracklet], a: usize, b: usize, c: &Crossing, scene: &Scene) -> Option<f64> {
    let window = (WINDOW_SECONDS * scene.fps) as usize;
    let (from, to) = (c.start.saturating_sub(window), (c.end + window + 1).min(scene.cumulative.len()));
    if scene.cuts.iter().any(|&t| t > from && t < to) {
        return None;
    }
    // En un partido hay miles de tracks: solo cuentan los que estan en este momento.
    let near: Vec<usize> = (0..tracks.len()).filter(|&k| tracks[k].first_frame() < to && tracks[k].last_observed() >= from).collect();
    let sides = [
        clean_feet(tracks, &near, a, from, c.start),
        clean_feet(tracks, &near, b, from, c.start),
        clean_feet(tracks, &near, a, c.end + 1, to),
        clean_feet(tracks, &near, b, c.end + 1, to),
    ];
    if sides.iter().any(|s| s.len() < MIN_CLEAN) {
        return None;
    }
    let points = in_player_heights(&sides, scene);
    let cost = |x: usize, y: usize| continuation_cost(&points[x], &points[y], scene.fps);
    Some(cost(0, 2)? + cost(1, 3)? - cost(0, 3)? - cost(1, 2)?)
}

type Path = Vec<(f64, [f64; 2])>;

/// Posiciones en metros aproximados: camara compensada y el alto de estos dos jugadores como regla.
fn in_player_heights(sides: &[Vec<(usize, BoxPx)>; 4], scene: &Scene) -> Vec<Path> {
    let world: Vec<Vec<(usize, BoxPx)>> = sides.iter().map(|s| s.iter().map(|(f, b)| (*f, to_world(b, scene.cumulative, *f, false))).collect()).collect();
    let mut heights: Vec<f64> = world.iter().flatten().map(|(_, b)| b.height()).collect();
    heights.sort_by(f64::total_cmp);
    let meter = (heights[heights.len() / 2] / PLAYER_METERS).max(1.0e-9);
    world.iter().map(|s| s.iter().map(|(f, b)| (*f as f64, b.feet().map(|v| v / meter))).collect()).collect()
}

/// Recta por minimos cuadrados: posicion en `at` y velocidad por cuadro.
fn fit_line(path: &Path, at: f64) -> Option<([f64; 2], [f64; 2])> {
    let n = path.len() as f64;
    let mean_t = path.iter().map(|p| p.0).sum::<f64>() / n;
    let spread: f64 = path.iter().map(|p| (p.0 - mean_t).powi(2)).sum();
    if spread <= 0.0 {
        return None;
    }
    let axis = |k: usize| {
        let mean = path.iter().map(|p| p.1[k]).sum::<f64>() / n;
        let slope = path.iter().map(|p| (p.0 - mean_t) * (p.1[k] - mean)).sum::<f64>() / spread;
        (mean + slope * (at - mean_t), slope)
    };
    let (x, y) = (axis(0), axis(1));
    Some(([x.0, y.0], [x.1, y.1]))
}

/// Que tan raro es que quien iba por `before` siga por `after`: se prolongan las dos rectas
/// hasta la mitad del hueco y se comparan posicion y velocidad. La tolerancia crece con el
/// hueco, como lo que puede cambiar una persona que corre.
fn continuation_cost(before: &Path, after: &Path, fps: f64) -> Option<f64> {
    let (last, first) = (before.last()?.0, after.first()?.0);
    let gap = (first - last) / fps;
    let middle = (first + last) * 0.5;
    let (p, v) = fit_line(before, middle)?;
    let (q, w) = fit_line(after, middle)?;
    let distance = (p[0] - q[0]).hypot(p[1] - q[1]);
    let speed = (v[0] - w[0]).hypot(v[1] - w[1]) * fps;
    let place = distance / (0.35 + 0.5 * gap + 0.25 * gap * gap);
    let turn = speed / (1.0 + 1.6 * gap);
    Some(0.5 * (place * place + turn * turn))
}

/// El cuadro del cruce donde mas cerca estuvieron: ahi el intercambio no da un salto.
fn closest_frame(a: &Tracklet, b: &Tracklet, c: &Crossing, scene: &Scene) -> usize {
    let distance = |t: usize| {
        let (p, q) = (world_at(a, t, scene)?.feet(), world_at(b, t, scene)?.feet());
        Some((p[0] - q[0]).hypot(p[1] - q[1]))
    };
    (c.start..=c.end)
        .filter_map(|t| distance(t).map(|d| (t, d)))
        .min_by(|x, y| x.1.total_cmp(&y.1))
        .map_or(c.start, |x| x.0)
}

/// Intercambia lo visto desde `from` (incluido) entre los dos tracks.
fn swap_from(a: &mut Tracklet, b: &mut Tracklet, from: usize) {
    let split = |track: &mut Tracklet| {
        let total = track.observations.len().max(1) as f32;
        let observations: BTreeMap<_, _> = track.observations.split_off(&from);
        // La firma no se guarda por observacion: se reparte en proporcion.
        let share = observations.len() as f32 / total;
        let signature = track.signature_sum.map(|v| v * share);
        track.signature_sum.iter_mut().for_each(|v| *v *= 1.0 - share);
        let (colors, kept) = std::mem::take(&mut track.colors).into_iter().partition(|c| c.frame >= from);
        track.colors = kept;
        let (review, kept): (Vec<_>, Vec<_>) = std::mem::take(&mut track.review).into_iter().partition(|&r| r >= from);
        track.review = kept;
        (observations, signature, colors, review)
    };
    let join = |track: &mut Tracklet, tail: (BTreeMap<_, _>, appearance::Signature, Vec<_>, Vec<usize>)| {
        track.observations.extend(tail.0);
        track.signature_sum.iter_mut().zip(tail.1).for_each(|(v, x)| *v += x);
        track.colors.extend(tail.2);
        track.review.extend(tail.3);
    };
    let (tail_a, tail_b) = (split(a), split(b));
    join(a, tail_b);
    join(b, tail_a);
    std::mem::swap(&mut a.last_frame, &mut b.last_frame);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player_tracking::TrackingParams;

    const N: usize = 60;

    fn caja(x: f64, y: f64) -> BoxPx {
        BoxPx { x1: x - 9.0, y1: y - 36.0, x2: x + 9.0, y2: y }
    }

    fn derecha(t: usize) -> BoxPx {
        caja(200.0 + 3.0 * t as f64, 300.0)
    }

    fn izquierda(t: usize) -> BoxPx {
        caja(377.0 - 3.0 * t as f64, 304.0)
    }

    fn firma(bin: usize) -> appearance::Signature {
        let mut s = [0.0; appearance::SIGNATURE_LEN];
        s[bin] = 1.0;
        s
    }

    /// Los colores de un partido donde los equipos se distinguen bien (1 y 34).
    fn equipos() -> TeamColors {
        let jugadores: Vec<Tracklet> = [1, 1, 34, 34]
            .iter()
            .enumerate()
            .map(|(k, &bin)| {
                let mut t = Tracklet::for_test(k as u32 + 1, &(0..N).map(|t| (t, derecha(t))).collect::<Vec<_>>());
                t.signature_sum = firma(bin);
                t
            })
            .collect();
        TeamColors::find(&jugadores, 25.0, &TrackingParams::default()).expect("dos colores")
    }

    fn revisa(tracks: &mut [Tracklet], cuts: &[usize]) -> CrossingReview {
        let cumulative = vec![CameraMotion::IDENTITY; N];
        tracks.iter_mut().for_each(|t| t.signature_sum = firma(1));
        review_crossings(tracks, &Scene { cumulative: &cumulative, cuts, fps: 25.0 }, Some(&equipos()), 0.5)
    }

    fn dos(a: impl Fn(usize) -> BoxPx, b: impl Fn(usize) -> BoxPx) -> Vec<Tracklet> {
        let arma = |id, f: &dyn Fn(usize) -> BoxPx| Tracklet::for_test(id, &(0..N).map(|t| (t, f(t))).collect::<Vec<_>>());
        vec![arma(1, &a), arma(2, &b)]
    }

    #[test]
    fn deshace_un_cambio_en_el_cruce() {
        // Se cruzan hacia el cuadro 30 y salen con el numero del otro.
        let mut tracks = dos(|t| if t < 30 { derecha(t) } else { izquierda(t) }, |t| if t < 30 { izquierda(t) } else { derecha(t) });
        let r = revisa(&mut tracks, &[]);
        assert_eq!((r.checked, r.swapped), (1, 1));
        for t in (0..20).chain(40..N) {
            assert_eq!(tracks[0].observations[&t].bbox, derecha(t), "cuadro {t}");
            assert_eq!(tracks[1].observations[&t].bbox, izquierda(t), "cuadro {t}");
        }
        assert_eq!(tracks[0].observations.len() + tracks[1].observations.len(), 2 * N);
    }

    #[test]
    fn un_cruce_bien_seguido_no_se_toca() {
        let mut tracks = dos(derecha, izquierda);
        let r = revisa(&mut tracks, &[]);
        assert_eq!((r.checked, r.swapped), (1, 0));
        assert!((0..N).all(|t| tracks[0].observations[&t].bbox == derecha(t)));
        assert!(tracks.iter().all(|t| t.review.is_empty()));
    }

    #[test]
    fn con_duda_no_cambia() {
        // Corren a la par, se tapan un segundo largo y salen a la par: vale igual cambiados o no.
        let aparte = |t: usize| if (18..42).contains(&t) { 4.0 } else { 17.5 };
        let mut tracks = dos(|t| caja(200.0 + 3.0 * t as f64, 300.0), |t| caja(200.0 + 3.0 * t as f64 + aparte(t), 300.0));
        let r = revisa(&mut tracks, &[]);
        assert_eq!((r.checked, r.swapped), (1, 0));
    }

    #[test]
    fn un_corte_de_plano_no_se_compara() {
        let mut tracks = dos(|t| if t < 30 { derecha(t) } else { izquierda(t) }, |t| if t < 30 { izquierda(t) } else { derecha(t) });
        assert_eq!(revisa(&mut tracks, &[30]), CrossingReview::default());
    }

    #[test]
    fn sin_saber_el_equipo_no_cambia() {
        let mut tracks = dos(|t| if t < 30 { derecha(t) } else { izquierda(t) }, |t| if t < 30 { izquierda(t) } else { derecha(t) });
        let cumulative = vec![CameraMotion::IDENTITY; N];
        let r = review_crossings(&mut tracks, &Scene { cumulative: &cumulative, cuts: &[], fps: 25.0 }, None, 0.5);
        assert_eq!((r.checked, r.swapped), (1, 0));
        assert_eq!(tracks[0].observations[&50].bbox, izquierda(50));
    }
}
