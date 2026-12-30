//! Los analisis largos ceden el equipo mientras el usuario reproduce o edita: si no, el video
//! baja de 60 a menos de 20 cuadros por segundo (medido con un Ryzen 5 3500U).
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// Cuanto dura cada aviso de la ventana. Si se cierra o se recarga, el analisis vuelve solo a su ritmo.
const UI_BUSY: Duration = Duration::from_millis(2500);
/// Lo que se descansa por cada segundo trabajado mientras la ventana esta en uso.
const REST_SHARE: f64 = 1.0;
/// Un cuadro muy lento no debe dejar el analisis parado mucho rato.
const LONGEST_REST: Duration = Duration::from_millis(400);

static BUSY_UNTIL_MS: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// La ventana avisa que se esta reproduciendo o editando.
pub fn ui_in_use() {
    BUSY_UNTIL_MS.store(now_ms() + UI_BUSY.as_millis() as u64, Ordering::Relaxed);
}

fn rest_for(worked: Duration, busy: bool) -> Duration {
    if busy { worked.mul_f64(REST_SHARE).min(LONGEST_REST) } else { Duration::ZERO }
}

/// Se llama tras cada cuadro, con lo que costo.
pub fn give_way(worked: Duration) {
    let rest = rest_for(worked, now_ms() < BUSY_UNTIL_MS.load(Ordering::Relaxed));
    if !rest.is_zero() {
        std::thread::sleep(rest);
    }
}

#[cfg(windows)]
mod thread_priority {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThread() -> isize;
        fn GetThreadPriority(thread: isize) -> i32;
        fn SetThreadPriority(thread: isize, priority: i32) -> i32;
    }
    pub const BELOW_NORMAL: i32 = -1;
    pub fn get() -> i32 {
        // SAFETY: el identificador del hilo actual siempre es valido.
        unsafe { GetThreadPriority(GetCurrentThread()) }
    }
    pub fn set(priority: i32) {
        // SAFETY: igual que arriba; si Windows no lo acepta, el hilo sigue como estaba.
        unsafe { SetThreadPriority(GetCurrentThread(), priority) };
    }
}

#[cfg(not(windows))]
mod thread_priority {
    pub const BELOW_NORMAL: i32 = 0;
    pub fn get() -> i32 {
        0
    }
    pub fn set(_: i32) {}
}

/// Prioridad de un hilo, para pasarla a los que cree: Windows no la hereda.
#[derive(Clone, Copy)]
pub struct Priority(i32);

impl Priority {
    pub fn current() -> Self {
        Self(thread_priority::get())
    }
    pub fn apply(self) {
        thread_priority::set(self.0);
    }
}

/// Este hilo trabaja en segundo plano: la ventana y el video van primero.
pub fn work_in_background() {
    Priority(thread_priority::BELOW_NORMAL).apply();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_descansa_mientras_se_usa_la_ventana() {
        let worked = Duration::from_millis(80);
        assert_eq!(rest_for(worked, false), Duration::ZERO);
        assert_eq!(rest_for(worked, true), worked.mul_f64(REST_SHARE));
        assert_eq!(rest_for(Duration::from_secs(9), true), LONGEST_REST);
    }

    #[test]
    fn los_hilos_nuevos_pueden_tomar_la_prioridad_del_que_los_crea() {
        std::thread::spawn(|| {
            work_in_background();
            let mine = Priority::current();
            let theirs = std::thread::spawn(move || {
                mine.apply();
                Priority::current().0
            });
            assert_eq!(theirs.join().unwrap(), mine.0);
            assert_eq!(mine.0, thread_priority::BELOW_NORMAL);
        })
        .join()
        .unwrap();
    }
}
