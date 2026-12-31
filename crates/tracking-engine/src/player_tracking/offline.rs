//! Etapa offline, cuando ya se recorrio todo el tramo:
//!
//! - Union de fragmentos: un track que termina se une al que empieza hasta
//!   `link_seconds` despues si el color se parece y el desplazamiento es
//!   posible con la camara compensada (no a traves de un corte de plano).
//! - Limpieza: fuera los cortos; huecos cortos rellenados y suavizado, ambos
//!   con la camara compensada para que un paneo no arrastre las cajas.
//! - Rol: arbitro por voto del detector en todo el track; equipos con
//!   k-medoides (k = 2) del color medio; lejos de los dos = «otro».

use super::appearance::{self, Signature};
use super::assignment::assign_max;
use super::geometry::{accumulate, transfer, BoxPx, CameraMotion};
use super::online::Tracklet;
use super::params::TrackingParams;

#[derive(Debug, Clone, PartialEq)]
pub struct Link {
    pub from_id: u32,
    pub to_id: u32,
    pub affinity: f64,
    pub doubtful: bool,
}

/// Une fragmentos del mismo jugador. Devuelve los tracks unidos y las uniones hechas.
pub fn link_fragments(
    mut tracks: Vec<Tracklet>,
    cameras: &[CameraMotion],
    scene_changes: &[f64],
    fps: f64,
    p: &TrackingParams,
    teams: Option<&TeamColors>,
) -> (Vec<Tracklet>, Vec<Link>) {
    let cumulative = accumulate(cameras);
    let n_link = (p.link_seconds * fps).round() as usize;
    let cuts: Vec<usize> = (0..scene_changes.len()).filter(|&t| scene_changes[t] >= p.scene_cut_threshold).collect();
    let mut links = Vec::new();
    for _round in 0..10 {
        struct Info {
            first: usize,
            last: usize,
            signature: Signature,
            referee: bool,
            team: Option<bool>,
        }
        let info: Vec<Info> = tracks
            .iter()
            .map(|t| Info {
                first: t.first_frame(),
                last: t.last_observed(),
                signature: t.mean_signature(),
                referee: t.referee_vote() >= p.referee_vote,
                team: teams.and_then(|c| c.side(c.balance(&t.mean_signature()))),
            })
            .collect();
        let n = tracks.len();
        let mut affinity = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                if i == j || info[j].first <= info[i].last {
                    continue;
                }
                let gap = info[j].first - info[i].last;
                if gap > n_link || info[i].referee != info[j].referee {
                    continue;
                }
                // Un rival no es el mismo jugador, por cerca que aparezca.
                if matches!((info[i].team, info[j].team), (Some(a), Some(b)) if a != b) {
                    continue;
                }
                if cuts.iter().any(|&c| c > info[i].last && c <= info[j].first) {
                    continue;
                }
                let s = appearance::similarity(&info[i].signature, &info[j].signature);
                if s < p.link_similarity {
                    continue;
                }
                let end = tracks[i].observations[&info[i].last].bbox;
                let start = tracks[j].observations[&info[j].first].bbox;
                let moved = transfer(&cumulative, info[i].last, info[j].first, end.feet());
                let h = 0.5 * (end.height() + start.height());
                let sf = start.feet();
                let d = ((moved[0] - sf[0]).powi(2) + (moved[1] - sf[1]).powi(2)).sqrt() / h.max(1.0);
                let limit = p.link_margin_heights + p.max_speed_heights * gap as f64 / fps;
                if d > limit {
                    continue;
                }
                affinity[i * n + j] = s * (1.0 - 0.5 * d / limit);
            }
        }
        let pairs = assign_max(&affinity, n, n, 1.0e-6);
        if pairs.is_empty() {
            break;
        }
        // destino[j] = i (j se funde en i).
        let mut merges: Vec<(usize, usize, bool)> = Vec::new();
        for &(i, j) in &pairs {
            let a = affinity[i * n + j];
            let row_second = second_best((0..n).map(|k| affinity[i * n + k]), a);
            let col_second = second_best((0..n).map(|k| affinity[k * n + j]), a);
            let margin = (a - row_second).min(a - col_second);
            let doubtful = margin < p.review_margin || a < p.link_similarity + 0.1;
            links.push(Link { from_id: tracks[i].id, to_id: tracks[j].id, affinity: a, doubtful });
            merges.push((i, j, doubtful));
        }
        // Aplicar en orden de inicio de j: en cadenas a->b->c, b ya esta dentro de a cuando llega c.
        merges.sort_by_key(|&(_, j, _)| info[j].first);
        let mut root: Vec<usize> = (0..n).collect();
        let mut removed = vec![false; n];
        for (i, j, doubtful) in merges {
            let mut r = i;
            while root[r] != r {
                r = root[r];
            }
            let first_j = tracks[j].first_frame();
            let review = std::mem::take(&mut tracks[j].review);
            // Observaciones y suma de firmas de j pasan a r.
            let (target, source) = pair_mut(&mut tracks, r, j);
            target.absorb(source);
            tracks[r].review.extend(review);
            if doubtful {
                tracks[r].review.push(first_j);
            }
            root[j] = r;
            removed[j] = true;
        }
        let mut k = 0;
        tracks.retain(|_| {
            let keep = !removed[k];
            k += 1;
            keep
        });
    }
    for t in tracks.iter_mut() {
        t.review.sort_unstable();
        t.review.dedup();
    }
    (tracks, links)
}

/// Dos elementos distintos de un slice, mutables a la vez.
pub(crate) fn pair_mut<T>(items: &mut [T], a: usize, b: usize) -> (&mut T, &mut T) {
    assert_ne!(a, b, "un fragmento no se une consigo mismo");
    if a < b {
        let (left, right) = items.split_at_mut(b);
        (&mut left[a], &mut right[0])
    } else {
        let (left, right) = items.split_at_mut(a);
        (&mut right[0], &mut left[b])
    }
}

fn second_best(values: impl Iterator<Item = f64>, best: f64) -> f64 {
    let mut seen_best = false;
    let mut second: f64 = 0.0;
    for v in values {
        if !seen_best && v == best {
            seen_best = true;
            continue;
        }
        second = second.max(v);
    }
    second
}

/// Una caja ya limpia de un cuadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CleanFrame {
    pub frame: usize,
    pub bbox: BoxPx,
    pub interpolated: bool,
}

/// Caja del cuadro `t` llevada al espacio del cuadro 0 (o al reves si `back`).
/// El movimiento es de similitud: se transforman los pies y se escala el tamano.
pub(crate) fn to_world(b: &BoxPx, cumulative: &[CameraMotion], t: usize, back: bool) -> BoxPx {
    let m = if back { Some(cumulative[t]) } else { cumulative[t].inverse() };
    let Some(m) = m else { return *b };
    let s = m.scale();
    let q = m.apply_point(b.feet());
    let (w, h) = (b.width() * s, b.height() * s);
    BoxPx { x1: q[0] - w * 0.5, y1: q[1] - h, x2: q[0] + w * 0.5, y2: q[1] }
}

/// Ruido de las cajas entre dos observaciones (agacharse, taparse a medias), en altos.
const JUMP_NOISE_HEIGHTS: f64 = 0.4;
/// Si en un mismo cuadro «saltan» a la vez al menos esta parte de los tracks vistos (y
/// 3 o mas), el salto es de la camara mal compensada, no de los jugadores: no se corta.
const CAMERA_JUMP_SHARE: f64 = 0.3;

/// Corta los tracks donde un paso entre dos observaciones seguidas es imposible para una
/// persona (`max_jump_heights`, camara compensada): ahi el numero paso a otro jugador, en
/// el seguimiento cuadro a cuadro o al unir fragmentos. Se hace antes de limpiar, asi el
/// relleno no tiende una caja por el pasto de una persona a la otra. Cada parte queda como
/// track aparte (las de despues con numero nuevo) y el corte, marcado para revisar.
/// Devuelve los tracks y cuantos cortes se hicieron.
pub fn split_at_jumps(tracks: Vec<Tracklet>, cumulative: &[CameraMotion], fps: f64, p: &TrackingParams) -> (Vec<Tracklet>, usize) {
    use std::collections::HashMap;
    // Candidatos por track y cuantos tracks se ven / saltan en cada cuadro.
    let mut candidates: Vec<Vec<usize>> = Vec::with_capacity(tracks.len());
    let mut jumping: HashMap<usize, usize> = HashMap::new();
    let mut seen: HashMap<usize, usize> = HashMap::new();
    for track in &tracks {
        let mut out = Vec::new();
        let mut previous: Option<(usize, BoxPx)> = None;
        for (&t, o) in &track.observations {
            *seen.entry(t).or_default() += 1;
            if t >= cumulative.len() {
                break;
            }
            let world = to_world(&o.bbox, cumulative, t, false);
            if let Some((pt, pw)) = previous {
                let h = pw.height().max(world.height()).max(1.0);
                let excess = (feet_distance(&pw, &world) / h - JUMP_NOISE_HEIGHTS).max(0.0);
                let speed = excess / ((t - pt) as f64 / fps);
                if speed > p.max_jump_heights {
                    out.push(t);
                    *jumping.entry(t).or_default() += 1;
                }
            }
            previous = Some((t, world));
        }
        candidates.push(out);
    }
    let camera = |t: usize| {
        let n = jumping.get(&t).copied().unwrap_or(0);
        n >= 3 && n as f64 >= CAMERA_JUMP_SHARE * seen.get(&t).copied().unwrap_or(1) as f64
    };
    let mut next_id = tracks.iter().map(|t| t.id).max().unwrap_or(0) + 1;
    let mut cuts = 0;
    let mut out = Vec::with_capacity(tracks.len());
    for (track, splits) in tracks.into_iter().zip(candidates) {
        let splits: Vec<usize> = splits.into_iter().filter(|&t| !camera(t)).collect();
        if splits.is_empty() {
            out.push(track);
            continue;
        }
        cuts += splits.len();
        let total = track.observations.len().max(1) as f32;
        let mut bounds = vec![usize::MIN];
        bounds.extend(splits.iter().copied());
        bounds.push(usize::MAX);
        for (k, w) in bounds.windows(2).enumerate() {
            let (from, to) = (w[0], w[1]);
            let observations: std::collections::BTreeMap<usize, _> = track.observations.range(from..to).map(|(&t, o)| (t, o.clone())).collect();
            if observations.is_empty() {
                continue;
            }
            let mut part = track.clone();
            // La firma no se guarda por observacion: cada parte se queda con la proporcion
            // (mismo color medio; el rol sale igual y la union ya se hizo).
            let share = observations.len() as f32 / total;
            part.signature_sum.iter_mut().for_each(|v| *v *= share);
            part.colors = track.colors.iter().filter(|c| c.frame >= from && c.frame < to).cloned().collect();
            part.review = track.review.iter().copied().filter(|&r| r >= from && r < to).collect();
            if k > 0 {
                part.id = next_id;
                next_id += 1;
                part.review.push(from);
            }
            part.observations = observations;
            out.push(part);
        }
    }
    (out, cuts)
}

/// Separacion minima entre los colores de los dos equipos para fiarse del color. Medido: 0,85
/// y 0,81 en los partidos donde sirve; con 0,5 (Nacional, por television) una misma camiseta
/// cambia mas de frente a espaldas y se cortaba al mismo jugador.
const TEAM_COLOR_SEPARATION: f64 = 0.65;
/// Cuanto tiene que inclinarse un color (0 = en el medio, 1 = igual al equipo) para contar.
const TEAM_COLOR_LEAN: f64 = 0.3;
/// Fragmentos (los mas largos) con los que se sacan los dos colores.
const TEAM_COLOR_FRAGMENTS: usize = 60;
/// Muestras limpias seguidas del otro color para creer que ya es otro jugador.
const TEAM_COLOR_RUN: usize = 4;
/// Para saber de que equipo es al empezar alcanza con estas.
const TEAM_COLOR_START: usize = 2;

/// Los colores de los dos equipos del tramo.
#[derive(Debug, Clone)]
pub struct TeamColors {
    teams: [Signature; 2],
    separation: f64,
}

impl TeamColors {
    /// `None` si no hay dos colores bien distintos.
    pub fn find(tracks: &[Tracklet], fps: f64, p: &TrackingParams) -> Option<TeamColors> {
        let mut players: Vec<&Tracklet> = tracks
            .iter()
            .filter(|t| t.observations.len() as f64 >= fps && t.referee_vote() < p.referee_vote && !appearance::is_empty(&t.signature_sum))
            .collect();
        players.sort_by_key(|t| (std::cmp::Reverse(t.observations.len()), t.id));
        players.truncate(TEAM_COLOR_FRAGMENTS);
        let n = players.len();
        if n < 4 {
            return None;
        }
        let signatures: Vec<Signature> = players.iter().map(|t| t.mean_signature()).collect();
        let weights: Vec<f64> = players.iter().map(|t| t.observations.len() as f64).collect();
        let mut d = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                d[i * n + j] = appearance::hellinger(&signatures[i], &signatures[j]);
            }
        }
        let (_, m) = k_medoids(&d, n, &weights, 2);
        let separation = d[m[0] * n + m[1]];
        (separation >= TEAM_COLOR_SEPARATION).then(|| TeamColors { teams: [signatures[m[0]], signatures[m[1]]], separation })
    }

    /// Hacia que equipo tira un color: positivo el primero, negativo el segundo.
    pub(crate) fn balance(&self, s: &Signature) -> f64 {
        (appearance::hellinger(s, &self.teams[1]) - appearance::hellinger(s, &self.teams[0])) / self.separation
    }

    pub(crate) fn side(&self, balance: f64) -> Option<bool> {
        (balance.abs() > TEAM_COLOR_LEAN).then_some(balance > 0.0)
    }
}

/// Corta los tracks donde el numero paso a un jugador del otro equipo.
///
/// En un cruce largo el seguimiento cuadro a cuadro puede salir con el rival. Se mira el
/// color solo donde nadie lo tapa: si `TEAM_COLOR_RUN` muestras limpias seguidas son del otro
/// equipo, ahi hay dos personas. El corte va, entre la ultima limpia de uno y la primera del
/// otro, donde mejor se reparten los colores. Se hace antes de unir fragmentos, asi cada
/// parte se une despues con su jugador. Arbitros aparte. Devuelve los tracks y los cortes.
pub fn split_at_team_changes(tracks: Vec<Tracklet>, teams: &TeamColors, p: &TrackingParams) -> (Vec<Tracklet>, usize) {
    use std::collections::{BTreeMap, HashMap};
    let mut boxes: HashMap<usize, Vec<(usize, BoxPx)>> = HashMap::new();
    for t in &tracks {
        for c in &t.colors {
            boxes.entry(c.frame).or_default();
        }
    }
    for (i, t) in tracks.iter().enumerate() {
        for (f, o) in &t.observations {
            if let Some(list) = boxes.get_mut(f) {
                list.push((i, o.bbox));
            }
        }
    }
    let mut next_id = tracks.iter().map(|t| t.id).max().unwrap_or(0) + 1;
    let mut cuts = 0;
    let mut out = Vec::with_capacity(tracks.len());
    for (i, track) in tracks.into_iter().enumerate() {
        if track.referee_vote() >= p.referee_vote {
            out.push(track);
            continue;
        }
        let balance: Vec<f64> = track.colors.iter().map(|c| teams.balance(&c.signature())).collect();
        let clean = |k: usize| {
            let f = track.colors[k].frame;
            let Some(own) = track.observations.get(&f) else { return false };
            boxes[&f].iter().all(|(j, b)| *j == i || own.bbox.iou(b) <= 0.02)
        };
        let mut side: Option<(bool, usize)> = None;
        let mut run: Vec<usize> = Vec::new();
        let mut splits: Vec<usize> = Vec::new();
        for k in (0..balance.len()).filter(|&k| clean(k)) {
            let Some(now) = teams.side(balance[k]) else {
                continue;
            };
            if run.first().is_some_and(|&r| (balance[r] > 0.0) != now) {
                run.clear();
            }
            run.push(k);
            match side {
                Some((s, _)) if s == now => {
                    side = Some((s, k));
                    run.clear();
                }
                Some((s, last)) if run.len() >= TEAM_COLOR_RUN => {
                    // Antes del corte tiran a `s`; despues, al otro.
                    let sign = if s { 1.0 } else { -1.0 };
                    let (mut sum, mut best) = (0.0, (0.0, last + 1));
                    for q in last + 1..run[0] {
                        sum += sign * balance[q];
                        if sum > best.0 {
                            best = (sum, q + 1);
                        }
                    }
                    splits.push(track.colors[best.1].frame);
                    side = Some((now, k));
                    run.clear();
                }
                None if run.len() >= TEAM_COLOR_START => {
                    side = Some((now, k));
                    run.clear();
                }
                _ => {}
            }
        }
        if splits.is_empty() {
            out.push(track);
            continue;
        }
        cuts += splits.len();
        let mut bounds = vec![usize::MIN];
        bounds.extend(splits);
        bounds.push(usize::MAX);
        for (k, w) in bounds.windows(2).enumerate() {
            let (from, to) = (w[0], w[1]);
            let observations: BTreeMap<usize, _> = track.observations.range(from..to).map(|(&t, o)| (t, o.clone())).collect();
            let Some(&last) = observations.keys().next_back() else { continue };
            let mut part = track.clone();
            part.colors.retain(|c| c.frame >= from && c.frame < to);
            // El color medio es el de sus muestras, no el mezclado de los dos jugadores.
            let own: Vec<Signature> = part.colors.iter().map(|c| c.signature()).collect();
            part.signature_sum = appearance::mean_signature(own.iter());
            part.signature_sum.iter_mut().for_each(|v| *v *= observations.len() as f32);
            part.review.retain(|&r| r >= from && r < to);
            part.last_frame = last;
            if k > 0 {
                part.id = next_id;
                next_id += 1;
                part.review.push(from);
            }
            part.observations = observations;
            out.push(part);
        }
    }
    (out, cuts)
}

/// Quita el medio de los tramos estimados de mas de `2 * edge` cuadros seguidos: cerca de
/// donde se perdio y de donde reaparecio la estimacion es buena; en el medio la caja termina
/// en el pasto o encima de otro. Devuelve cuantas cajas se quitaron.
pub fn trim_long_estimates(tracks: &mut [Vec<CleanFrame>], edge: usize) -> usize {
    let mut removed = 0;
    for track in tracks.iter_mut() {
        let mut keep = vec![true; track.len()];
        let mut i = 0;
        while i < track.len() {
            let start = i;
            while i < track.len() && track[i].interpolated && (i == start || track[i].frame == track[i - 1].frame + 1) {
                i += 1;
            }
            if i - start > 2 * edge {
                keep[start + edge..i - edge].iter_mut().for_each(|k| *k = false);
            }
            i = i.max(start + 1);
        }
        let before = track.len();
        let mut k = keep.into_iter();
        track.retain(|_| k.next().unwrap_or(true));
        removed += before - track.len();
    }
    removed
}

/// Cuanto mas alta que el jugador (sobre su alto) tiene que ser la caja de un cruce para no fiarse.
const CROSSING_STRETCH: f64 = 0.12;
/// Detecciones limpias a cada lado del cruce que dan el alto del jugador, y cuantas hacen falta.
const CROSSING_CLEAN: usize = 8;
const CROSSING_CLEAN_MIN: usize = 3;
/// Mas lejos que esto (segundos) el alto ya puede ser otro: se acerco o se alejo de la camara.
const CROSSING_REACH_SECONDS: f64 = 3.0;

/// Corrige los pies de quien queda detras en un cruce.
///
/// Cuando dos jugadores se tapan, el detector suele dar una caja que va desde la cabeza del
/// de atras hasta los pies del de adelante: los pies del de atras caen sobre el otro y todo
/// lo que lo sigue salta con ellos. La cabeza si se ve, y su alto se conoce por las
/// detecciones limpias de antes y despues (con la camara compensada, asi el zoom no
/// cuenta): los pies suben a ese alto de la cabeza. Al de adelante le pasa al reves (la
/// caja sube hasta la cabeza del otro y los pies estan bien), por eso solo se cambia si asi
/// quedan mas cerca de la recta entre donde se le vio limpio antes y despues. Las cajas
/// cortas no se alargan: agachado o en un grupo, el alto no dice donde pisa. Devuelve
/// cuantas cajas cambio.
pub fn fix_crossing_feet(tracks: &mut [Tracklet], cumulative: &[CameraMotion], fps: f64, p: &TrackingParams) -> usize {
    let max_gap = p.frames(p.link_seconds, fps);
    let reach = (CROSSING_REACH_SECONDS * fps).round() as usize;
    let worlds: Vec<Vec<(usize, BoxPx)>> = tracks
        .iter()
        .map(|t| t.observations.range(..cumulative.len()).map(|(&f, o)| (f, to_world(&o.bbox, cumulative, f, false))).collect())
        .collect();
    // Donde esta cada uno en cada cuadro, tambien en sus huecos: en un cruce es normal que
    // solo quede una caja para los dos.
    let mut present: Vec<Vec<(usize, BoxPx)>> = vec![Vec::new(); cumulative.len()];
    for (j, world) in worlds.iter().enumerate() {
        for (k, &(f, b)) in world.iter().enumerate() {
            present[f].push((j, b));
            if let Some(&(g, c)) = world.get(k + 1).filter(|(g, _)| g - f - 1 <= max_gap) {
                for t in f + 1..g {
                    present[t].push((j, b.lerp(&c, (t - f) as f64 / (g - f) as f64)));
                }
            }
        }
    }
    let mut fixed = 0;
    for (i, track) in tracks.iter_mut().enumerate() {
        let world = &worlds[i];
        let others = |f: usize, b: &BoxPx| -> Option<f64> {
            present[f].iter().filter(|(j, o)| *j != i && b.iou(o) > p.occlusion_iou).map(|(_, o)| o.y2).max_by(f64::total_cmp)
        };
        let front: Vec<Option<f64>> = world.iter().map(|(f, b)| others(*f, b)).collect();
        // Alto, altura de los pies y momento de las detecciones limpias mas cercanas, hacia un lado.
        let side = |k: usize, indices: &mut dyn Iterator<Item = usize>| -> Option<(f64, f64, f64)> {
            let near: Vec<usize> = indices.take_while(|&n| world[n].0.abs_diff(world[k].0) <= reach).filter(|&n| front[n].is_none()).take(CROSSING_CLEAN).collect();
            if near.len() < CROSSING_CLEAN_MIN {
                return None;
            }
            let mut heights: Vec<f64> = near.iter().map(|&n| world[n].1.height()).collect();
            heights.sort_by(f64::total_cmp);
            let mean = |value: &dyn Fn(usize) -> f64| near.iter().map(|&n| value(n)).sum::<f64>() / near.len() as f64;
            Some((heights[heights.len() / 2], mean(&|n| world[n].1.y2), mean(&|n| world[n].0 as f64)))
        };
        for k in 0..world.len() {
            let Some(other_feet) = front[k] else { continue };
            let (f, b) = world[k];
            let (Some((ha, ya, ta)), Some((hb, yb, tb))) = (side(k, &mut (0..k).rev()), side(k, &mut (k + 1..world.len()))) else { continue };
            let t = ((f as f64 - ta) / (tb - ta)).clamp(0.0, 1.0);
            let (height, line) = (ha + (hb - ha) * t, ya + (yb - ya) * t);
            let feet = b.y1 + height;
            let stretched = b.height() > height * (1.0 + CROSSING_STRETCH);
            if !stretched || other_feet <= feet || (feet - line).abs() >= (b.y2 - line).abs() {
                continue;
            }
            let image = to_world(&BoxPx { y2: feet, ..b }, cumulative, f, true);
            if let Some(o) = track.observations.get_mut(&f) {
                o.bbox = image;
                fixed += 1;
            }
        }
    }
    fixed
}

/// Quita los tramos de cajas estimadas (sin deteccion) donde la caja tendria que moverse
/// mas de `max_step_heights` altos en un cuadro (camara compensada), contando la entrada y
/// la salida del tramo: medido en la app, una caja estimada saltaba de una persona a otra
/// (hasta 36 m/s) mientras las detectadas no se movian. Mejor el hueco vacio que una caja
/// sobre otro jugador o el pasto. Devuelve cuantos cuadros se quitaron.
pub fn drop_impossible_estimates(tracks: &mut [Vec<CleanFrame>], max_step_heights: f64, cumulative: &[CameraMotion]) -> usize {
    // En la imagen, subir o bajar es alejarse o acercarse: con la camara alta un pixel en
    // vertical son varios metros mas que uno en horizontal (el salto medido de 36 m/s era
    // casi todo vertical y en altos parecia chico). Solo para estimadas: quitar una caja
    // inventada de mas no pierde nada visto.
    const DEPTH_WEIGHT: f64 = 2.5;
    let weighted = |p: &BoxPx, q: &BoxPx| {
        let (a, b) = (p.feet(), q.feet());
        (a[0] - b[0]).hypot((a[1] - b[1]) * DEPTH_WEIGHT)
    };
    let mut removed = 0;
    for track in tracks.iter_mut() {
        let world: Vec<BoxPx> = track.iter().map(|c| if c.frame < cumulative.len() { to_world(&c.bbox, cumulative, c.frame, false) } else { c.bbox }).collect();
        let step = |i: usize| {
            let (p, q) = (&world[i - 1], &world[i]);
            let frames = (track[i].frame - track[i - 1].frame).max(1) as f64;
            weighted(p, q) / p.height().max(q.height()).max(1.0) / frames
        };
        let mut drop = vec![false; track.len()];
        let mut i = 0;
        while i < track.len() {
            if !track[i].interpolated {
                i += 1;
                continue;
            }
            let start = i;
            while i < track.len() && track[i].interpolated {
                i += 1;
            }
            // Pasos dentro del tramo y al entrar/salir (con la deteccion de cada lado).
            let first = start.max(1);
            let last = i.min(track.len() - 1);
            if (first..=last).any(|k| k >= 1 && step(k) > max_step_heights) {
                drop[start..i].iter_mut().for_each(|d| *d = true);
            }
        }
        let before = track.len();
        let mut k = 0;
        track.retain(|_| {
            let keep = !drop[k];
            k += 1;
            keep
        });
        removed += before - track.len();
    }
    removed
}

/// Paso maximo (en alturas de cuerpo por cuadro, camara compensada) entre dos
/// observaciones de un mismo jugador antes de sospechar que el numero paso a otra persona.
const JUMP_HEIGHTS: f64 = 1.2;

/// Cuadros donde un jugador «salta» mas de lo que puede correr: posible cambio de
/// persona. Se miran las detecciones crudas (antes del suavizado, que reparte el salto
/// en varios cuadros) con la camara compensada; el paso se divide por los cuadros entre
/// las dos observaciones, asi un hueco no cuenta como salto.
pub fn suspicious_jumps(observations: impl Iterator<Item = (usize, BoxPx)>, cumulative: &[CameraMotion]) -> Vec<usize> {
    let mut out = Vec::new();
    let mut previous: Option<(usize, BoxPx)> = None;
    for (t, b) in observations {
        if t >= cumulative.len() {
            break;
        }
        let world = to_world(&b, cumulative, t, false);
        if let Some((pt, pw)) = previous {
            let h = pw.height().max(world.height()).max(1.0);
            let step = feet_distance(&pw, &world) / h / (t - pt) as f64;
            if step > JUMP_HEIGHTS {
                out.push(t);
            }
        }
        previous = Some((t, world));
    }
    out
}

/// Fuera los cortos, huecos cortos rellenados y suavizado (con la camara compensada).
pub fn clean_track(track: &Tracklet, cumulative: &[CameraMotion], fps: f64, p: &TrackingParams) -> Option<Vec<CleanFrame>> {
    let n_min = (p.minimum_track_seconds * fps).round() as usize;
    let n_interp = (p.interpolate_seconds * fps).round() as usize;
    let n_smooth = ((p.smooth_seconds * fps).round() as usize).max(1);
    if track.observations.len() < n_min {
        return None;
    }
    let frames: Vec<usize> = track.observations.keys().copied().collect();
    let mut segments: Vec<Vec<usize>> = vec![vec![frames[0]]];
    for &t in &frames[1..] {
        let last = *segments.last().unwrap().last().unwrap();
        if t - last - 1 > n_interp {
            segments.push(vec![t]);
        } else {
            segments.last_mut().unwrap().push(t);
        }
    }
    let mut out = Vec::new();
    for seg in segments {
        let (first, last) = (seg[0], *seg.last().unwrap());
        let world: Vec<(usize, BoxPx)> = seg.iter().map(|&t| (t, to_world(&track.observations[&t].bbox, cumulative, t, false))).collect();
        // Interpolacion lineal cuadro a cuadro.
        let mut filled: Vec<BoxPx> = Vec::with_capacity(last - first + 1);
        let mut k = 0;
        for t in first..=last {
            while k + 1 < world.len() && world[k + 1].0 <= t {
                k += 1;
            }
            let (ta, a) = world[k];
            if ta == t || k + 1 >= world.len() {
                filled.push(a);
            } else {
                let (tb, b) = world[k + 1];
                filled.push(a.lerp(&b, (t - ta) as f64 / (tb - ta) as f64));
            }
        }
        let smoothed = smooth(&filled, n_smooth);
        for (offset, b) in smoothed.iter().enumerate() {
            let t = first + offset;
            out.push(CleanFrame {
                frame: t,
                bbox: to_world(b, cumulative, t, true),
                interpolated: !track.observations.contains_key(&t),
            });
        }
    }
    Some(out)
}

/// Distancia maxima (en alturas de su caja) entre el jugador tapado y quien lo tapa en
/// los extremos del hueco.
const BRIDGE_HEIGHTS: f64 = 1.0;
/// En el medio del hueco, quien lo tapa puede alejarse hasta esto de la recta entre
/// donde se perdio y donde reaparecio.
const BRIDGE_CORRIDOR: f64 = 1.5;
/// Costo de pasar a otro compañero (en alturas de cuerpo), mas su distancia al anterior.
const SWITCH_PENALTY: f64 = 0.6;
/// Costo por cuadro de no seguir a nadie (peor que un compañero a menos de 1 altura).
const ALONE_COST: f64 = 1.0;

fn feet_distance(a: &BoxPx, b: &BoxPx) -> f64 {
    let (fa, fb) = (a.feet(), b.feet());
    (fa[0] - fb[0]).hypot(fa[1] - fb[1])
}

/// Caja de `size` (ancho y alto) con los pies en `feet`.
fn box_at(feet: [f64; 2], size: (f64, f64)) -> BoxPx {
    BoxPx { x1: feet[0] - size.0 * 0.5, y1: feet[1] - size.1, x2: feet[0] + size.0 * 0.5, y2: feet[1] }
}

/// Rellena los huecos largos de un jugador, hasta `max_gap` cuadros, cuando la
/// union ya lo junto.
///
/// Por cada cuadro del hueco elige (Viterbi) a quien seguir: un compañero que lo
/// tapa (cruces y aglomeraciones) o «nadie» (un jugador solo que el detector no
/// vio). La cadena empieza pegada a donde se perdio y termina donde reaparecio;
/// cambiar de compañero cuesta y solo conviene cuando los dos estan juntos. Con un
/// compañero la caja va sobre el (con el desplazamiento de los extremos que se
/// desvanece), asi no queda en el pasto entre dos grupos; con «nadie» va en linea
/// recta en la cancha (compensando la camara), a lo sumo `max_alone` cuadros
/// seguidos. Si no alcanza, el hueco queda vacio. Los cuadros agregados quedan como
/// interpolados. Devuelve cuantos se agregaron.
pub fn bridge_occlusions(tracks: &mut [Vec<CleanFrame>], max_gap: usize, max_alone: usize, cumulative: &[CameraMotion]) -> usize {
    use std::collections::HashMap;
    const NOBODY: usize = usize::MAX;
    let maps: Vec<HashMap<usize, BoxPx>> = tracks.iter().map(|t| t.iter().map(|c| (c.frame, c.bbox)).collect()).collect();
    // Quienes hay en cada cuadro (en orden de track, como recorrer 0..n): antes, por
    // cada cuadro de cada hueco se miraban todos los tracks del partido.
    let mut by_frame: HashMap<usize, Vec<usize>> = HashMap::new();
    for (j, map) in maps.iter().enumerate() {
        for &frame in map.keys() {
            by_frame.entry(frame).or_default().push(j);
        }
    }
    for list in by_frame.values_mut() {
        list.sort_unstable();
    }
    let in_camera = |f: usize| f < cumulative.len();
    let mut added = 0;
    for i in 0..tracks.len() {
        let mut extra: Vec<CleanFrame> = Vec::new();
        for w in tracks[i].windows(2) {
            let (a, b) = (w[0].frame, w[1].frame);
            if b <= a + 1 || b - a - 1 > max_gap || !in_camera(b) {
                continue;
            }
            let (mine_a, mine_b) = (w[0].bbox, w[1].bbox);
            // Recta en la cancha (camara compensada), vuelta a la imagen en cada cuadro.
            let (wa, wb) = (to_world(&mine_a, cumulative, a, false), to_world(&mine_b, cumulative, b, false));
            let expected = |f: usize| {
                let t = (f - a) as f64 / (b - a) as f64;
                let bx = to_world(&wa.lerp(&wb, t), cumulative, f, true);
                (bx, bx.height().max(1.0), t)
            };
            // Candidatos por cuadro: (track o NOBODY, costo de estar ahi).
            let mut cands: Vec<Vec<(usize, f64)>> = Vec::with_capacity(b - a + 1);
            for f in a..=b {
                let (e, h, _) = expected(f);
                let ef = e.feet();
                let limit = if f == a || f == b { BRIDGE_HEIGHTS } else { BRIDGE_CORRIDOR };
                let anchor = if f == a { Some(&mine_a) } else if f == b { Some(&mine_b) } else { None };
                let mut list: Vec<(usize, f64)> = by_frame
                    .get(&f)
                    .map_or(&[][..], |present| present.as_slice())
                    .iter()
                    .copied()
                    .filter(|&j| j != i)
                    .filter_map(|j| {
                        let o = maps[j].get(&f)?;
                        let q = o.feet();
                        let d = match anchor {
                            Some(m) => feet_distance(o, m) / h,
                            None => (q[0] - ef[0]).hypot(q[1] - ef[1]) / h,
                        };
                        (d <= limit).then_some((j, d))
                    })
                    .collect();
                list.push((NOBODY, ALONE_COST));
                cands.push(list);
            }
            // Viterbi: costo acumulado y de donde viene.
            let mut cost: Vec<f64> = cands[0].iter().map(|c| c.1).collect();
            let mut back: Vec<Vec<usize>> = vec![Vec::new()];
            for k in 1..cands.len() {
                let f = a + k;
                let h = expected(f).1;
                let mut next = Vec::with_capacity(cands[k].len());
                let mut from = Vec::with_capacity(cands[k].len());
                for &(j, d) in &cands[k] {
                    let (best, arg) = cands[k - 1]
                        .iter()
                        .enumerate()
                        .map(|(p, &(pj, _))| {
                            let step = if pj == j {
                                0.0
                            } else if pj == NOBODY || j == NOBODY {
                                SWITCH_PENALTY
                            } else {
                                // El cambio se mide en este cuadro: el nuevo puede no existir en el anterior.
                                SWITCH_PENALTY + maps[pj].get(&f).map_or(f64::INFINITY, |o| feet_distance(o, &maps[j][&f])) / h
                            };
                            (cost[p] + step, p)
                        })
                        .min_by(|x, y| x.0.total_cmp(&y.0))
                        .unwrap();
                    next.push(best + d);
                    from.push(arg);
                }
                cost = next;
                back.push(from);
            }
            let (mut idx, _) = cost.iter().enumerate().min_by(|x, y| x.1.total_cmp(y.1)).unwrap();
            let mut chosen = vec![0usize; cands.len()];
            for k in (0..cands.len()).rev() {
                chosen[k] = cands[k][idx].0;
                if k > 0 {
                    idx = back[k][idx];
                }
            }
            // Demasiado tiempo sin nadie a quien seguir: no se inventa.
            let mut run = 0usize;
            let mut too_long = false;
            for &c in &chosen[1..chosen.len() - 1] {
                run = if c == NOBODY { run + 1 } else { 0 };
                too_long |= run > max_alone;
            }
            if too_long {
                continue;
            }
            let offset = |j: usize, f: usize, mine: &BoxPx| {
                if j == NOBODY {
                    return [0.0, 0.0];
                }
                let (o, p) = (maps[j][&f].feet(), mine.feet());
                [p[0] - o[0], p[1] - o[1]]
            };
            let (d_a, d_b) = (offset(chosen[0], a, &mine_a), offset(chosen[cands.len() - 1], b, &mine_b));
            let mut feet: Vec<[f64; 2]> = Vec::with_capacity(b - a + 1);
            let mut sizes: Vec<(f64, f64)> = Vec::with_capacity(b - a + 1);
            for f in a..=b {
                let (e, _, t) = expected(f);
                sizes.push((e.width(), e.height()));
                let j = chosen[f - a];
                feet.push(if f == a {
                    mine_a.feet()
                } else if f == b {
                    mine_b.feet()
                } else if j == NOBODY {
                    e.feet()
                } else {
                    let o = maps[j][&f].feet();
                    [o[0] + d_a[0] * (1.0 - t) + d_b[0] * t, o[1] + d_a[1] * (1.0 - t) + d_b[1] * t]
                });
            }
            // Suavizado corto: sin saltos al entrar o salir de un compañero.
            let n = feet.len();
            for f in a + 1..b {
                let k = f - a;
                let lo = k.saturating_sub(2);
                let hi = (k + 2).min(n - 1);
                let m = (hi - lo + 1) as f64;
                let x = feet[lo..=hi].iter().map(|p| p[0]).sum::<f64>() / m;
                let y = feet[lo..=hi].iter().map(|p| p[1]).sum::<f64>() / m;
                extra.push(CleanFrame { frame: f, bbox: box_at([x, y], sizes[k]), interpolated: true });
            }
        }
        if !extra.is_empty() {
            added += extra.len();
            tracks[i].extend(extra);
            tracks[i].sort_by_key(|c| c.frame);
        }
    }
    added
}

/// Media movil centrada, repitiendo los extremos (igual al prototipo).
fn smooth(boxes: &[BoxPx], window: usize) -> Vec<BoxPx> {
    if window <= 1 || boxes.len() < 3 {
        return boxes.to_vec();
    }
    let pad = window / 2;
    let n = boxes.len() as isize;
    (0..boxes.len())
        .map(|i| {
            let mut acc = [0.0f64; 4];
            for k in 0..window {
                let idx = (i as isize + k as isize - pad as isize).clamp(0, n - 1) as usize;
                let b = boxes[idx];
                acc[0] += b.x1;
                acc[1] += b.y1;
                acc[2] += b.x2;
                acc[3] += b.y2;
            }
            let w = window as f64;
            BoxPx { x1: acc[0] / w, y1: acc[1] / w, x2: acc[2] / w, y2: acc[3] / w }
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Team0,
    Team1,
    Referee,
    Other,
}

/// Rol de cada track (mismo orden que `tracks`). `cuts` son los cuadros con
/// corte de plano: cada toma se agrupa aparte (un equipo puede verse distinto
/// en un plano abierto que en uno cercano); sus dos grupos se emparejan con los
/// equipos del tramo y cada jugador va al equipo mas parecido entre la
/// referencia del tramo y la de su toma.
pub fn assign_roles(tracks: &[&Tracklet], p: &TrackingParams, cuts: &[usize]) -> Vec<Role> {
    let mut roles = vec![Role::Other; tracks.len()];
    let mut players = Vec::new();
    for (k, t) in tracks.iter().enumerate() {
        if t.referee_vote() >= p.referee_vote {
            roles[k] = Role::Referee;
        } else {
            players.push(k);
        }
    }
    if players.is_empty() {
        return roles;
    }
    let signatures: Vec<Signature> = players.iter().map(|&k| tracks[k].mean_signature()).collect();
    let weights: Vec<f64> = players.iter().map(|&k| tracks[k].observations.len() as f64).collect();
    let n = players.len();
    // Hellinger es simetrica: se calcula media matriz y se copia.
    let mut d = vec![0.0; n * n];
    for i in 0..n {
        for j in i + 1..n {
            let value = appearance::hellinger(&signatures[i], &signatures[j]);
            d[i * n + j] = value;
            d[j * n + i] = value;
        }
        d[i * n + i] = appearance::hellinger(&signatures[i], &signatures[i]);
    }
    let (_, medoids) = k_medoids(&d, n, &weights, 2);
    if medoids.len() < 2 {
        for &k in &players {
            roles[k] = Role::Team0;
        }
        return roles;
    }
    let separation = d[medoids[0] * n + medoids[1]];
    let limit = p.other_distance_minimum.max(p.other_distance * separation);
    let reference = [signatures[medoids[0]], signatures[medoids[1]]];

    let mut sorted_cuts: Vec<usize> = cuts.to_vec();
    sorted_cuts.sort_unstable();
    sorted_cuts.dedup();
    // Plano de cada jugador (cortes <= su primer cuadro) con busqueda binaria, y los
    // jugadores agrupados por plano de una vez: antes, por cada plano se recorrian
    // todos los jugadores y por cada uno todos los cortes (O(cortes^2 x jugadores)).
    let mut by_shot: Vec<Vec<usize>> = vec![Vec::new(); sorted_cuts.len() + 1];
    for idx in 0..n {
        let first = tracks[players[idx]].first_frame();
        by_shot[sorted_cuts.partition_point(|&c| c <= first)].push(idx);
    }
    for members in by_shot {
        if members.is_empty() {
            continue;
        }
        let mut refs: [Vec<Signature>; 2] = [vec![reference[0]], vec![reference[1]]];
        if members.len() >= p.min_players_per_shot {
            let m = members.len();
            let mut ds = vec![0.0; m * m];
            for a in 0..m {
                for b in 0..m {
                    ds[a * m + b] = d[members[a] * n + members[b]];
                }
            }
            let w: Vec<f64> = members.iter().map(|&idx| weights[idx]).collect();
            let (_, ms) = k_medoids(&ds, m, &w, 2);
            let h0 = signatures[members[ms[0]]];
            let h1 = signatures[members[ms[1]]];
            let direct = appearance::similarity(&h0, &reference[0]) + appearance::similarity(&h1, &reference[1]);
            let crossed = appearance::similarity(&h0, &reference[1]) + appearance::similarity(&h1, &reference[0]);
            if direct >= crossed {
                refs[0].push(h0);
                refs[1].push(h1);
            } else {
                refs[1].push(h0);
                refs[0].push(h1);
            }
        }
        for &idx in &members {
            let dist = |team: usize| refs[team].iter().map(|r| appearance::hellinger(&signatures[idx], r)).fold(f64::INFINITY, f64::min);
            let (d0, d1) = (dist(0), dist(1));
            let (team, best, other) = if d1 < d0 { (1, d1, d0) } else { (0, d0, d1) };
            let doubtful = other - best < p.other_margin || best > p.other_distance_maximum;
            roles[players[idx]] = if best > limit && doubtful {
                Role::Other
            } else if team == 0 {
                Role::Team0
            } else {
                Role::Team1
            };
        }
    }
    roles
}

/// k-medoides con pesos sobre una matriz de distancias `n x n`.
/// Con k = 2 prueba todas las parejas (optimo exacto; con un arranque voraz un
/// portero puede quedar de medoide y partir mal los equipos). Con otro k, PAM
/// simple con inicio determinista (el de mas peso y despues el mas lejano).
pub fn k_medoids(d: &[f64], n: usize, weights: &[f64], k: usize) -> (Vec<usize>, Vec<usize>) {
    if n < k {
        return ((0..n).map(|i| i % k).collect(), (0..n).collect());
    }
    if k == 2 {
        let mut best = (f64::INFINITY, 0usize, 1usize);
        for i in 0..n {
            for j in i + 1..n {
                let cost: f64 = (0..n).map(|m| weights[m] * d[m * n + i].min(d[m * n + j])).sum();
                if cost < best.0 {
                    best = (cost, i, j);
                }
            }
        }
        let (_, i, j) = best;
        let groups = (0..n).map(|m| usize::from(d[m * n + j] < d[m * n + i])).collect();
        return (groups, vec![i, j]);
    }
    let argmax = |values: &mut dyn Iterator<Item = f64>| {
        let mut best = (0usize, f64::NEG_INFINITY);
        for (i, v) in values.enumerate() {
            if v > best.1 {
                best = (i, v);
            }
        }
        best.0
    };
    let mut medoids = vec![argmax(&mut weights.iter().copied())];
    while medoids.len() < k {
        let next = argmax(&mut (0..n).map(|i| medoids.iter().map(|&m| d[i * n + m]).fold(f64::INFINITY, f64::min) * weights[i]));
        medoids.push(next);
    }
    let nearest = |medoids: &[usize]| -> Vec<usize> {
        (0..n)
            .map(|i| {
                let mut best = (0usize, f64::INFINITY);
                for (c, &m) in medoids.iter().enumerate() {
                    if d[i * n + m] < best.1 {
                        best = (c, d[i * n + m]);
                    }
                }
                best.0
            })
            .collect()
    };
    for _ in 0..50 {
        let groups = nearest(&medoids);
        let mut next = Vec::with_capacity(k);
        for c in 0..k {
            let members: Vec<usize> = (0..n).filter(|&i| groups[i] == c).collect();
            if members.is_empty() {
                next.push(medoids[c]);
                continue;
            }
            let mut best = (members[0], f64::INFINITY);
            for &m in &members {
                let cost: f64 = members.iter().map(|&j| d[m * n + j] * weights[j]).sum();
                if cost < best.1 {
                    best = (m, cost);
                }
            }
            next.push(best.0);
        }
        if next == medoids {
            break;
        }
        medoids = next;
    }
    (nearest(&medoids), medoids)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_partido_con_mucho_zoom_acumulado_no_pierde_las_cajas() {
        let cumulative = accumulate(&vec![CameraMotion { m: [0.999, 0.0, 0.1, 0.0, 0.999, 0.1] }; 60_000]);
        let b = BoxPx { x1: 100.0, y1: 200.0, x2: 130.0, y2: 260.0 };
        for t in [100, 20_000, 59_999] {
            let world = to_world(&b, &cumulative, t, false);
            let back = to_world(&world, &cumulative, t, true);
            assert!((back.x1 - b.x1).abs() < 0.01 && (back.height() - b.height()).abs() < 0.01, "cuadro {t}: {back:?}");
        }
    }

    #[test]
    fn k_medoides_separa_dos_grupos() {
        // Puntos en una linea: 0, 1, 2 y 10, 11.
        let x: [f64; 5] = [0.0, 1.0, 2.0, 10.0, 11.0];
        let n = x.len();
        let mut d = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                d[i * n + j] = (x[i] - x[j]).abs();
            }
        }
        let (groups, medoids) = k_medoids(&d, n, &[1.0; 5], 2);
        assert_eq!(groups[0], groups[1]);
        assert_eq!(groups[1], groups[2]);
        assert_eq!(groups[3], groups[4]);
        assert_ne!(groups[0], groups[3]);
        assert!(medoids.contains(&1));
    }

    /// Paso maximo por cuadro como en el motor: 7 altos por segundo a 12,5 cps.
    const PASO: f64 = 7.0 / 12.5;

    #[test]
    fn quita_las_cajas_estimadas_que_saltan_mas_de_lo_posible() {
        let caja = |x: f64| BoxPx { x1: x - 5.0, y1: 20.0, x2: x + 5.0, y2: 50.0 };
        let c = |f: usize, x: f64, interpolated: bool| CleanFrame { frame: f, bbox: caja(x), interpolated };
        let camara = [CameraMotion::IDENTITY; 32];
        // Detectado 0-3, estimado 4-9 con un salto de 52 px (1,7 altos) en el 7, detectado 10-12.
        let mut con_salto: Vec<CleanFrame> = (0..4).map(|f| c(f, 100.0, false)).collect();
        con_salto.extend((4..10).map(|f| c(f, if f < 7 { 100.0 } else { 152.0 }, true)));
        con_salto.extend((10..13).map(|f| c(f, 152.0, false)));
        // Estimado sin saltos: se queda.
        let tranquilo: Vec<CleanFrame> = (0..13).map(|f| c(f, 200.0 + f as f64, (4..10).contains(&f))).collect();
        let mut tracks = vec![con_salto, tranquilo];
        assert_eq!(drop_impossible_estimates(&mut tracks, PASO, &camara), 6);
        assert!(tracks[0].iter().all(|f| !f.interpolated));
        assert_eq!(tracks[0].len(), 7);
        assert_eq!(tracks[1].len(), 13);
        // Un salto casi vertical (en profundidad): 14 px abajo y 12 al costado en un cuadro.
        let mut hondo: Vec<CleanFrame> = (0..4).map(|f| c(f, 100.0, false)).collect();
        hondo.extend((4..10).map(|f| {
            let mut x = c(f, if f < 7 { 100.0 } else { 88.0 }, true);
            if f >= 7 {
                x.bbox.y1 += 14.0;
                x.bbox.y2 += 14.0;
            }
            x
        }));
        let mut hondos = vec![hondo];
        assert_eq!(drop_impossible_estimates(&mut hondos, PASO, &camara), 6);
        // Un salto entre detecciones (no estimadas) no lo toca: eso lo corta `split_at_jumps`.
        let mut detectado = vec![(0..6).map(|f| c(f, if f < 3 { 100.0 } else { 200.0 }, false)).collect::<Vec<_>>()];
        assert_eq!(drop_impossible_estimates(&mut detectado, PASO, &camara), 0);
    }

    #[test]
    fn corta_el_track_donde_el_numero_salta_a_otra_persona() {
        let caja = |x: f64| BoxPx { x1: x - 5.0, y1: 20.0, x2: x + 5.0, y2: 50.0 };
        let p = TrackingParams::default();
        let fps = 12.5;
        let cumulative = accumulate(&[CameraMotion::IDENTITY; 40]);
        // Camina 2 px por cuadro (0,07 altos); en el 6 el número aparece 120 px más allá
        // (4 altos en 0,08 s: imposible); después sigue caminando.
        let saltando: Vec<(usize, BoxPx)> = (0..12).map(|f| (f, caja(if f < 6 { 100.0 + 2.0 * f as f64 } else { 230.0 + 2.0 * f as f64 }))).collect();
        let normal: Vec<(usize, BoxPx)> = (0..12).map(|f| (f, caja(300.0 + 3.0 * f as f64))).collect();
        let (parts, cuts) = split_at_jumps(vec![Tracklet::for_test(7, &saltando), Tracklet::for_test(8, &normal)], &cumulative, fps, &p);
        assert_eq!(cuts, 1);
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[0].id, 7);
        assert_eq!(parts[0].last_observed(), 5);
        assert_eq!(parts[1].first_frame(), 6);
        assert!(parts[1].review.contains(&6));
        assert!(parts[1].id > 8, "numero nuevo: {}", parts[1].id);
        assert_eq!(parts[2].observations.len(), 12);
        // Con un hueco, el mismo desplazamiento a lo largo de 2 s es posible: no se corta.
        let lento: Vec<(usize, BoxPx)> = [(0, caja(100.0)), (25, caja(220.0))].to_vec();
        let (_, cuts) = split_at_jumps(vec![Tracklet::for_test(1, &lento)], &cumulative, fps, &p);
        assert_eq!(cuts, 0);
        // Si saltan muchos a la vez es la cámara mal compensada: no se corta.
        let todos: Vec<Tracklet> = (0..4).map(|k| Tracklet::for_test(k, &(0..12).map(|f| (f, caja(50.0 * k as f64 + if f < 6 { 0.0 } else { 120.0 }))).collect::<Vec<_>>())).collect();
        let (parts, cuts) = split_at_jumps(todos, &cumulative, fps, &p);
        assert_eq!((parts.len(), cuts), (4, 0));
    }

    #[test]
    fn rellena_el_hueco_siguiendo_a_quien_lo_tapa() {
        let caja = |x: f64, y: f64| BoxPx { x1: x - 5.0, y1: y - 30.0, x2: x + 5.0, y2: y };
        let cuadro = |f: usize, b: BoxPx| CleanFrame { frame: f, bbox: b, interpolated: false };
        // El compañero camina en x = 100 + 2f; el tapado va pegado y falta de 3 a 8.
        let companero: Vec<CleanFrame> = (0..12).map(|f| cuadro(f, caja(100.0 + 2.0 * f as f64, 50.0))).collect();
        let tapado = vec![cuadro(0, caja(104.0, 50.0)), cuadro(1, caja(106.0, 50.0)), cuadro(2, caja(108.0, 50.0)), cuadro(9, caja(122.0, 50.0)), cuadro(10, caja(124.0, 50.0))];
        let lejos: Vec<CleanFrame> = (0..12).map(|f| cuadro(f, caja(400.0, 50.0))).collect();
        let mut tracks = vec![tapado, companero, lejos];
        assert_eq!(bridge_occlusions(&mut tracks, 10, 0, &[CameraMotion::IDENTITY; 64]), 6);
        let f5 = tracks[0].iter().find(|c| c.frame == 5).unwrap();
        assert!(f5.interpolated);
        assert!((f5.bbox.feet()[0] - 114.0).abs() < 0.5, "{:?}", f5.bbox.feet());
        // Sin nadie cerca no se inventa nada.
        let mut solos = vec![vec![cuadro(0, caja(0.0, 50.0)), cuadro(6, caja(10.0, 50.0))], lejos_vec()];
        assert_eq!(bridge_occlusions(&mut solos, 10, 0, &[CameraMotion::IDENTITY; 64]), 0);
        fn lejos_vec() -> Vec<CleanFrame> {
            (0..8).map(|f| CleanFrame { frame: f, bbox: BoxPx { x1: 395.0, y1: 20.0, x2: 405.0, y2: 50.0 }, interpolated: false }).collect()
        }
    }

    #[test]
    fn en_un_cruce_pasa_de_un_compañero_a_otro_sin_quedar_en_el_pasto() {
        let caja = |x: f64| BoxPx { x1: x - 5.0, y1: 20.0, x2: x + 5.0, y2: 50.0 };
        let cuadro = |f: usize, x: f64| CleanFrame { frame: f, bbox: caja(x), interpolated: false };
        // Se pierde junto al A (x = 100) y reaparece junto al B (x = 150); A y B se juntan en el cuadro 5.
        let a: Vec<CleanFrame> = (0..12).map(|f| cuadro(f, if f <= 5 { 100.0 + 5.0 * f as f64 } else { 125.0 })).collect();
        // B recién aparece en el cuadro 4 (el cambio no puede mirar un cuadro en que no estaba).
        let b: Vec<CleanFrame> = (4..12).map(|f| cuadro(f, if f >= 5 { 125.0 + 5.0 * (f - 5) as f64 } else { 130.0 })).collect();
        let tapado = vec![cuadro(0, 102.0), cuadro(10, 152.0)];
        let mut tracks = vec![tapado, a, b];
        assert_eq!(bridge_occlusions(&mut tracks, 12, 0, &[CameraMotion::IDENTITY; 64]), 9);
        for c in tracks[0].iter().filter(|c| c.interpolated) {
            let x = c.bbox.feet()[0];
            let cerca = [&tracks[1], &tracks[2]].iter().any(|t| t.iter().any(|o| o.frame == c.frame && (o.bbox.feet()[0] - x).abs() <= 6.0));
            assert!(cerca, "cuadro {} en x = {x}: lejos de los dos", c.frame);
        }
    }

    #[test]
    fn un_jugador_solo_se_rellena_en_linea_recta_si_el_hueco_es_corto() {
        let caja = |x: f64| BoxPx { x1: x - 5.0, y1: 20.0, x2: x + 5.0, y2: 50.0 };
        let solo = vec![CleanFrame { frame: 0, bbox: caja(100.0), interpolated: false }, CleanFrame { frame: 6, bbox: caja(160.0), interpolated: false }];
        let camara = [CameraMotion::IDENTITY; 16];
        let mut corto = vec![solo.clone()];
        assert_eq!(bridge_occlusions(&mut corto, 10, 5, &camara), 5);
        let f3 = corto[0].iter().find(|c| c.frame == 3).unwrap();
        assert!((f3.bbox.feet()[0] - 130.0).abs() < 1.0, "{:?}", f3.bbox.feet());
        // Mas cuadros solo de los permitidos: queda vacio.
        let mut largo = vec![solo];
        assert_eq!(bridge_occlusions(&mut largo, 10, 3, &camara), 0);
    }

    #[test]
    fn marca_el_salto_de_un_numero_a_otra_persona() {
        let caja = |x: f64| BoxPx { x1: x - 5.0, y1: 20.0, x2: x + 5.0, y2: 50.0 };
        let mut cajas: Vec<(usize, BoxPx)> = (0..5).map(|f| (f, caja(100.0 + 2.0 * f as f64))).collect();
        cajas.push((5, caja(160.0))); // 52 px en un cuadro con 30 px de alto
        cajas.push((9, caja(180.0))); // 20 px en 4 cuadros: normal
        assert_eq!(suspicious_jumps(cajas.into_iter(), &[CameraMotion::IDENTITY; 16]), vec![5]);
    }

    #[test]
    fn en_un_cruce_los_pies_del_tapado_no_se_van_al_otro() {
        let caja = |x: f64, y1: f64, y2: f64| BoxPx { x1: x - 10.0, y1, x2: x + 10.0, y2 };
        // El 1 (atras, 45 px de alto) se cruza en 10..14 con el 2 (adelante, pies 20 px mas abajo):
        // su caja llega hasta los pies del otro.
        let atras: Vec<(usize, BoxPx)> = (0..25).map(|f| (f, caja(100.0, 50.0, if (10..15).contains(&f) { 113.0 } else { 95.0 }))).collect();
        let adelante: Vec<(usize, BoxPx)> = (0..25).map(|f| (f, caja(52.0 + 4.0 * f as f64, 70.0, 115.0))).collect();
        let mut tracks = vec![Tracklet::for_test(1, &atras), Tracklet::for_test(2, &adelante)];
        let camara = [CameraMotion::IDENTITY; 25];
        assert_eq!(fix_crossing_feet(&mut tracks, &camara, 12.5, &TrackingParams::default()), 5);
        for f in 0..25 {
            assert!((tracks[0].observations[&f].bbox.y2 - 95.0).abs() < 1e-6, "cuadro {f}");
            // Al de adelante se le ven los pies: no se toca.
            assert_eq!(tracks[1].observations[&f].bbox, adelante[f].1);
        }
        // Sin nadie encima, una caja mas alta (un salto, brazos arriba) se queda como esta.
        let mut solo = vec![Tracklet::for_test(1, &atras)];
        assert_eq!(fix_crossing_feet(&mut solo, &camara, 12.5, &TrackingParams::default()), 0);
    }

    #[test]
    fn el_numero_que_pasa_a_un_rival_se_corta_en_el_cruce() {
        use super::super::online::ColorSample;
        let caja = |x: f64| BoxPx { x1: x - 10.0, y1: 50.0, x2: x + 10.0, y2: 95.0 };
        let firma = |equipo: usize| {
            let mut s = [0f32; appearance::SIGNATURE_LEN];
            s[equipo] = 1.0;
            s
        };
        let track = |id: u32, x: f64, color: &dyn Fn(usize) -> usize| {
            let mut t = Tracklet::for_test(id, &(0..60).map(|f| (f, caja(x))).collect::<Vec<_>>());
            t.colors = (0..60).step_by(3).map(|f| ColorSample::new(f, &firma(color(f)))).collect();
            t.signature_sum = appearance::mean_signature(t.colors.iter().map(|c| c.signature()).collect::<Vec<_>>().iter());
            t
        };
        let mut tracks = vec![track(1, 100.0, &|f| usize::from(f >= 30)), track(2, 200.0, &|_| 0), track(3, 300.0, &|_| 0), track(4, 400.0, &|_| 1), track(5, 500.0, &|_| 1)];
        // Un color distinto suelto no alcanza.
        tracks[1].colors[7] = ColorSample::new(21, &firma(1));
        let p = TrackingParams::default();
        let teams = TeamColors::find(&tracks, 12.5, &p).unwrap();
        let (tracks, cuts) = split_at_team_changes(tracks, &teams, &p);
        assert_eq!((tracks.len(), cuts), (6, 1));
        assert_eq!((tracks[0].last_observed(), tracks[1].first_frame(), tracks[1].id), (29, 30, 6));
    }

    #[test]
    fn una_estimacion_larga_solo_queda_en_los_extremos() {
        let caja = BoxPx { x1: 0.0, y1: 0.0, x2: 10.0, y2: 30.0 };
        let hueco = |n: usize| (0..n + 2).map(|f| CleanFrame { frame: f, bbox: caja, interpolated: f > 0 && f <= n }).collect::<Vec<_>>();
        let mut tracks = vec![hueco(30), hueco(20)];
        assert_eq!(trim_long_estimates(&mut tracks, 10), 10);
        assert!(tracks[0].iter().all(|c| c.frame <= 10 || c.frame >= 21));
        assert_eq!(tracks[1].len(), 22);
    }

    #[test]
    fn suavizado_conserva_una_recta() {
        let boxes: Vec<BoxPx> = (0..20).map(|i| BoxPx { x1: i as f64, y1: 0.0, x2: i as f64 + 10.0, y2: 30.0 }).collect();
        let s = smooth(&boxes, 5);
        for i in 2..18 {
            assert!((s[i].x1 - i as f64).abs() < 1e-9);
        }
    }
}
