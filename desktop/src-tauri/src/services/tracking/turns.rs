// Turnos de los analisis largos: uno de cada tipo a la vez. Cada uno abre su modelo, su FFmpeg y
// cientos de MB; varios clips juntos dejaban sin memoria a un equipo de 6 GB.
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::Duration;

/// Cada cuanto se mira si cancelaron uno que espera.
const CANCEL_CHECK: Duration = Duration::from_millis(200);

pub struct Turns {
    /// (proximo numero, los que trabajan o esperan, por orden de llegada).
    line: Mutex<(u64, VecDeque<u64>)>,
    moved: Condvar,
}

/// Al soltarlo (tambien si el analisis falla) pasa el siguiente.
pub struct Turn<'a> {
    turns: &'a Turns,
    number: u64,
}

impl Turns {
    pub const fn new() -> Self {
        Self { line: Mutex::new((0, VecDeque::new())), moved: Condvar::new() }
    }

    /// Espera su turno; `None` si se cancela antes. `on_wait` avisa que hay otro delante.
    pub fn wait(&self, cancel: &AtomicBool, on_wait: impl FnOnce()) -> Option<Turn<'_>> {
        let mut line = self.line.lock().unwrap_or_else(|error| error.into_inner());
        let number = line.0;
        line.0 += 1;
        line.1.push_back(number);
        let turn = Turn { turns: self, number };
        if line.1.front() != Some(&number) {
            drop(line);
            on_wait();
            line = self.line.lock().unwrap_or_else(|error| error.into_inner());
        }
        while line.1.front() != Some(&number) {
            if cancel.load(Ordering::Relaxed) {
                // Soltar el turno vuelve a pedir la fila.
                drop(line);
                return None;
            }
            line = self.moved.wait_timeout(line, CANCEL_CHECK).unwrap_or_else(|error| error.into_inner()).0;
        }
        drop(line);
        // La cancelación puede llegar justo cuando termina el turno anterior.
        if cancel.load(Ordering::Relaxed) { None } else { Some(turn) }
    }
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        let mut line = self.turns.line.lock().unwrap_or_else(|error| error.into_inner());
        line.1.retain(|number| *number != self.number);
        drop(line);
        self.turns.moved.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    #[test]
    fn una_tarea_cancelada_no_arranca_aunque_la_fila_este_libre() {
        let turns = Turns::new();
        assert!(turns.wait(&AtomicBool::new(true), || {}).is_none());
        assert!(turns.wait(&AtomicBool::new(false), || {}).is_some());
    }

    #[test]
    fn pasan_de_a_uno_por_orden_y_se_puede_cancelar_la_espera() {
        static TURNS: Turns = Turns::new();
        let go = AtomicBool::new(false);
        let first = TURNS.wait(&go, || panic!("no hay nadie delante")).unwrap();
        let (waiting, waits) = channel();
        let (done, finished) = channel();
        let cancel_second = std::sync::Arc::new(AtomicBool::new(false));
        let mut threads = Vec::new();
        for name in [2, 3] {
            let (waiting, done, cancel_second) = (waiting.clone(), done.clone(), cancel_second.clone());
            threads.push(std::thread::spawn(move || {
                let never = AtomicBool::new(false);
                let cancel = if name == 2 { &*cancel_second } else { &never };
                let turn = TURNS.wait(cancel, || waiting.send(name).unwrap());
                done.send((name, turn.is_some())).unwrap();
            }));
            assert_eq!(waits.recv().unwrap(), name);
        }
        cancel_second.store(true, Ordering::Relaxed);
        assert_eq!(finished.recv().unwrap(), (2, false));
        assert!(finished.recv_timeout(Duration::from_millis(300)).is_err(), "el tercero espera al primero");
        drop(first);
        assert_eq!(finished.recv().unwrap(), (3, true));
        threads.into_iter().for_each(|thread| thread.join().unwrap());
        assert!(TURNS.line.lock().unwrap().1.is_empty());
    }
}
