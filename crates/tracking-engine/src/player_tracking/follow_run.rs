//! Seguir jugadores elegidos en un tramo del video, **con verificación de ida y vuelta**.
//!
//! 1. Hacia adelante: el seguidor de `follow` desde la caja de cada jugador.
//! 2. Hacia atrás: desde la última caja de cada jugador, otro seguimiento hasta el principio
//!    (leyendo el video por tramos de `CHUNK_FRAMES` cuadros, del final al principio).
//! 3. Se comparan: si al volver se llega a otra persona, en algún punto hubo un cambio de
//!    persona; lo seguido se corta donde dejan de coincidir y se avisa («cambio»). Si la vuelta
//!    se detiene antes (no pudo confirmar un cruce), ese punto queda marcado «revisar».
//!
//! Así se aprovecha que no se va en vivo (Metrica sigue mientras reproduce y no puede volver).
//! Cuesta el doble de cálculo.

use super::appearance::RgbImage;
use super::detector::YoloxDetector;
use super::follow::{feet_distance, FollowResult, FollowTarget, Follower, StopReason};
use super::geometry::BoxPx;
use super::video::FrameReader;

/// Cuadros que se leen de una vez al ir hacia atrás (≈ 2 s; a 540p, unos 40 MB).
const CHUNK_FRAMES: usize = 25;
/// Cuadros seguidos con cajas distintas (ida y vuelta) para dar por hecho un cambio de persona.
const DISAGREE_FRAMES: usize = 3;
/// Por debajo de esto no vale la pena verificar (cuadros seguidos).
const MIN_VERIFY_FRAMES: usize = 5;

/// Cómo terminó el seguimiento de un jugador.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ending {
    /// No se lo encontró (tapado o fuera de la imagen).
    Lost,
    /// Dos personas parecidas que no se pudieron distinguir.
    Doubt,
    /// Al volver hacia atrás no se llegó a la misma persona: pudo cambiar de persona aquí.
    Switch,
    /// Llegó al final del tramo.
    End,
    /// Lo detuvo el usuario.
    Canceled,
}

/// Lo seguido de un jugador: cajas por cuadro (del tramo, 0 = el de las cajas iniciales).
#[derive(Debug, Clone, PartialEq)]
pub struct PlayerRun {
    pub id: u32,
    pub frames: Vec<(usize, BoxPx)>,
    /// Cuadro desde el que no hay datos fiables y por qué.
    pub stop: (usize, Ending),
    /// Cuadros que conviene revisar (cruces decididos con poca diferencia o sin confirmar).
    pub reviews: Vec<usize>,
}

/// En qué parte va.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Forward,
    Backward,
}

/// Resultado de comparar la ida con la vuelta.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// Coinciden hasta el principio.
    Confirmed,
    /// Dejan de coincidir: lo seguido vale hasta antes de este cuadro.
    SwitchAt(usize),
    /// La vuelta se detuvo en este cuadro sin desacuerdos: lo anterior no se pudo confirmar.
    Unconfirmed(usize),
}

/// La misma persona en la ida y en la vuelta (cajas parecidas o pies cerca).
fn same_person(a: &BoxPx, b: &BoxPx) -> bool {
    let h = a.height().max(b.height()).max(1.0);
    a.iou(b) >= 0.3 || feet_distance(a, b) / h < 0.5
}

/// Compara lo seguido hacia adelante con lo seguido hacia atrás desde su última caja.
/// `backward_stop`: cuadro donde se detuvo la vuelta (`None` si llegó al principio).
pub fn verify(forward: &[(usize, BoxPx)], backward: &[(usize, BoxPx)], backward_stop: Option<usize>) -> Verdict {
    let back: std::collections::HashMap<usize, &BoxPx> = backward.iter().map(|(f, b)| (*f, b)).collect();
    let mut last_agree: Option<usize> = None;
    let mut run = 0usize;
    for (f, b) in forward.iter().rev() {
        let Some(o) = back.get(f) else { continue };
        if same_person(b, o) {
            last_agree = Some(*f);
            run = 0;
        } else {
            run += 1;
            if run >= DISAGREE_FRAMES {
                // El cambio está entre el último cuadro en que coincidían y este.
                return Verdict::SwitchAt(last_agree.unwrap_or(forward.last().map_or(0, |x| x.0)));
            }
        }
    }
    match backward_stop {
        Some(s) if forward.first().is_some_and(|x| x.0 + MIN_VERIFY_FRAMES < s) => Verdict::Unconfirmed(s),
        _ => Verdict::Confirmed,
    }
}

/// Lo que se necesita para leer el tramo: abre un lector desde el cuadro `first` (del tramo)
/// con `count` cuadros, del tamaño `width`×`height`.
pub type OpenReader<'a> = dyn FnMut(usize, usize) -> std::io::Result<FrameReader> + 'a;

/// Sigue a `targets` desde el cuadro 0 del tramo hasta `max_frames` cuadros (o hasta que se
/// detengan todos) y, con `verify_back`, verifica hacia atrás. `make_detector` recibe el primer
/// cuadro (para elegir dispositivo). `progress(fase, cuadro)` devuelve `false` para detener.
#[allow(clippy::too_many_arguments)]
pub fn follow_clip(
    open: &mut OpenReader,
    width: usize,
    height: usize,
    max_frames: usize,
    targets: &[FollowTarget],
    make_detector: impl FnOnce(&RgbImage) -> Result<YoloxDetector, String>,
    verify_back: bool,
    progress: &mut dyn FnMut(Phase, usize) -> bool,
) -> Result<(Vec<PlayerRun>, bool), String> {
    let mut reader = open(0, max_frames + 1).map_err(|e| e.to_string())?;
    let first = reader.next_frame().map_err(|e| e.to_string())?.ok_or("no hay cuadros desde ese momento")?.to_vec();
    let first_img = RgbImage { data: &first, width, height };
    let detector = make_detector(&first_img)?;
    let mut follower = Follower::new(detector, &first_img, targets);
    let mut runs: Vec<PlayerRun> = targets.iter().map(|t| PlayerRun { id: t.id, frames: vec![(0, t.bbox)], stop: (0, Ending::End), reviews: Vec::new() }).collect();
    let mut stopped: Vec<bool> = vec![false; targets.len()];
    let mut k = 0usize;
    let mut canceled = false;
    while follower.active() > 0 && k < max_frames {
        if !progress(Phase::Forward, k) {
            canceled = true;
            break;
        }
        let Some(frame) = reader.next_frame().map_err(|e| e.to_string())? else { break };
        k += 1;
        for (id, result) in follower.step(&RgbImage { data: frame, width, height }).map_err(|e| e.to_string())? {
            let Some(i) = runs.iter().position(|r| r.id == id) else { continue };
            record(&mut runs[i], &mut stopped[i], result, k);
        }
    }
    drop(reader);
    for (r, s) in runs.iter_mut().zip(&stopped) {
        if !s {
            r.stop = (k, if canceled { Ending::Canceled } else { Ending::End });
        }
    }
    if verify_back && !canceled {
        let detector = follower.into_detector();
        canceled = !backward(open, width, height, &mut runs, detector, progress)?;
    }
    Ok((runs, canceled))
}

/// Anota en `run` lo que pasó en el cuadro `frame` de la ida (el seguidor cuenta igual que el tramo).
fn record(run: &mut PlayerRun, stopped: &mut bool, result: FollowResult, frame: usize) {
    match result {
        FollowResult::Found(b) => run.frames.push((frame, b)),
        FollowResult::Decided { frames, review } => {
            if review {
                run.reviews.push(frames[0].0);
            }
            run.frames.extend(frames);
        }
        FollowResult::Stopped { reason, frame } => {
            *stopped = true;
            run.stop = (
                frame,
                match reason {
                    StopReason::Lost => Ending::Lost,
                    StopReason::Doubt => Ending::Doubt,
                },
            );
        }
        FollowResult::Missing => {}
    }
}

/// Vuelta: desde la última caja de cada jugador hacia el principio. Corta lo seguido donde
/// ida y vuelta dejan de coincidir. Devuelve `false` si se canceló.
fn backward(open: &mut OpenReader, width: usize, height: usize, runs: &mut [PlayerRun], detector: YoloxDetector, progress: &mut dyn FnMut(Phase, usize) -> bool) -> Result<bool, String> {
    let ends: Vec<usize> = runs.iter().map(|r| r.frames.last().map_or(0, |x| x.0)).collect();
    let Some(&top) = ends.iter().max() else { return Ok(true) };
    if top < MIN_VERIFY_FRAMES {
        return Ok(true);
    }
    let mut detector = Some(detector);
    let mut follower: Option<Follower> = None;
    let mut back: Vec<Vec<(usize, BoxPx)>> = vec![Vec::new(); runs.len()];
    let mut back_stop: Vec<Option<usize>> = vec![None; runs.len()];
    let mut added = vec![false; runs.len()];
    let mut chunk_end = top as isize;
    while chunk_end >= 0 {
        let end = chunk_end as usize;
        let start = end.saturating_sub(CHUNK_FRAMES - 1);
        let mut reader = open(start, end - start + 1).map_err(|e| e.to_string())?;
        let mut frames: Vec<Vec<u8>> = Vec::with_capacity(end - start + 1);
        while frames.len() < end - start + 1 {
            let Some(f) = reader.next_frame().map_err(|e| e.to_string())? else { break };
            frames.push(f.to_vec());
        }
        drop(reader);
        for (offset, data) in frames.iter().enumerate().rev() {
            let f = start + offset;
            if f > top {
                continue;
            }
            if !progress(Phase::Backward, f) {
                return Ok(false);
            }
            let img = RgbImage { data, width, height };
            // Avanza un cuadro (hacia atrás) a los que ya se siguen.
            if let Some(fw) = follower.as_mut() {
                for (id, result) in fw.step(&img).map_err(|e| e.to_string())? {
                    let Some(i) = runs.iter().position(|r| r.id == id) else { continue };
                    let to_clip = |n: usize| top - n;
                    match result {
                        FollowResult::Found(b) => back[i].push((f, b)),
                        FollowResult::Decided { frames, .. } => back[i].extend(frames.into_iter().map(|(n, b)| (to_clip(n), b))),
                        FollowResult::Stopped { frame, .. } => back_stop[i] = Some(to_clip(frame)),
                        FollowResult::Missing => {}
                    }
                }
            }
            // Empiezan los que terminaron la ida en este cuadro (desde su última caja).
            for i in 0..runs.len() {
                if added[i] || ends[i] != f || ends[i] < MIN_VERIFY_FRAMES {
                    continue;
                }
                added[i] = true;
                let target = FollowTarget { id: runs[i].id, bbox: runs[i].frames.last().expect("al menos la inicial").1 };
                back[i].push((f, target.bbox));
                match follower.as_mut() {
                    Some(fw) => fw.add_target(&img, &target),
                    None => follower = Some(Follower::new(detector.take().expect("un detector"), &img, &[target])),
                }
            }
            let all_added = (0..runs.len()).all(|i| added[i] || ends[i] < MIN_VERIFY_FRAMES);
            if all_added && follower.as_ref().is_some_and(|fw| fw.active() == 0) {
                chunk_end = -1;
                break;
            }
        }
        if chunk_end >= 0 {
            chunk_end = start as isize - 1;
        }
    }
    for (i, run) in runs.iter_mut().enumerate() {
        if !added[i] {
            continue;
        }
        back[i].sort_by_key(|x| x.0);
        match verify(&run.frames, &back[i], back_stop[i]) {
            Verdict::Confirmed => {}
            Verdict::SwitchAt(f) => {
                run.frames.retain(|x| x.0 < f);
                run.reviews.retain(|&r| r < f);
                run.stop = (f, Ending::Switch);
            }
            Verdict::Unconfirmed(f) => {
                if !run.reviews.contains(&f) {
                    run.reviews.push(f);
                }
            }
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b(x: f64) -> BoxPx {
        BoxPx { x1: x, y1: 100.0, x2: x + 10.0, y2: 130.0 }
    }

    #[test]
    fn ida_y_vuelta_iguales_confirma() {
        let fwd: Vec<(usize, BoxPx)> = (0..20).map(|f| (f, b(f as f64 * 2.0))).collect();
        assert_eq!(verify(&fwd, &fwd, None), Verdict::Confirmed);
    }

    #[test]
    fn detecta_el_cambio_de_persona() {
        // Ida: la persona A (x = 0..) hasta el cuadro 9 y luego salta a B (x = 200..).
        let fwd: Vec<(usize, BoxPx)> = (0..20).map(|f| (f, if f < 10 { b(f as f64) } else { b(200.0 + f as f64) })).collect();
        // Vuelta desde B: sigue a B hasta el principio.
        let back: Vec<(usize, BoxPx)> = (0..20).map(|f| (f, b(200.0 + f as f64))).collect();
        assert_eq!(verify(&fwd, &back, None), Verdict::SwitchAt(10));
    }

    #[test]
    fn vuelta_que_se_detiene_queda_sin_confirmar() {
        let fwd: Vec<(usize, BoxPx)> = (0..20).map(|f| (f, b(f as f64))).collect();
        let back: Vec<(usize, BoxPx)> = (12..20).map(|f| (f, b(f as f64))).collect();
        assert_eq!(verify(&fwd, &back, Some(12)), Verdict::Unconfirmed(12));
    }
}
