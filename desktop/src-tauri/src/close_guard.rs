// Cierre de la app en Windows. Tauri recibe los avisos de sus otros hilos en una ventana interna
// («Tao Thread Event Target»), visible para Windows pero no para el usuario. `taskkill` sin /F manda
// la orden de cierre a la ventana que este por delante, y a veces es esa: se destruia, la app
// seguia abierta y ya ningun cierre funcionaba («failed to send message to the webview»).
use tauri::{AppHandle, Runtime};

/// La ventana interna deja de aceptar el cierre y se lo pasa a la principal, que guarda antes de
/// salir. Hay que llamarla en el hilo principal (Windows solo deja hacerlo al dueño de la ventana).
#[cfg(windows)]
pub fn protect_event_window<R: Runtime>(app: &AppHandle<R>) {
    use tauri::Manager;
    let Some(main) = app.get_webview_window("main").and_then(|window| window.hwnd().ok()) else {
        log::warn!("cierre: no se encontro la ventana principal");
        return;
    };
    if !windows::redirect_close(main.0 as isize) {
        log::warn!("cierre: no se pudo proteger la ventana interna");
    }
}

#[cfg(not(windows))]
pub fn protect_event_window<R: Runtime>(_app: &AppHandle<R>) {}

/// Ultimo recurso de la ventana cuando ya guardo todo y Tauri no consigue cerrarla.
#[tauri::command]
pub fn quit_now() {
    log::warn!("cierre: la ventana no respondio; se termina la app con todo guardado");
    crate::services::live_recorder::close_all();
    std::process::exit(0);
}

#[cfg(windows)]
mod windows {
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumThreadWindows, GetClassNameW, PostMessageW, WM_CLOSE,
    };
    use windows_sys::core::BOOL;

    const EVENT_WINDOW_CLASS: &str = "Tao Thread Event Target";
    const SUBCLASS_ID: usize = 0x70BB1;

    fn class_of(window: HWND) -> String {
        let mut name = [0u16; 64];
        // SAFETY: el tamaño que se pasa es el del bufer.
        let length = unsafe { GetClassNameW(window, name.as_mut_ptr(), name.len() as i32) };
        String::from_utf16_lossy(&name[..length.max(0) as usize])
    }

    unsafe extern "system" fn collect(window: HWND, found: LPARAM) -> BOOL {
        if class_of(window) == EVENT_WINDOW_CLASS {
            // SAFETY: `found` apunta al vector de `redirect_close`, vivo mientras se enumera.
            unsafe { (*(found as *mut Vec<HWND>)).push(window) };
        }
        1
    }

    unsafe extern "system" fn on_message(
        window: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        target: usize,
    ) -> LRESULT {
        if message == WM_CLOSE {
            // SAFETY: si la ventana ya no existe, Windows solo devuelve un error.
            unsafe { PostMessageW(target as HWND, WM_CLOSE, 0, 0) };
            return 0;
        }
        // SAFETY: lo demas sigue su camino habitual.
        unsafe { DefSubclassProc(window, message, wparam, lparam) }
    }

    /// Las ventanas internas de este hilo mandan su cierre a `target`. `false` si no hay ninguna.
    pub fn redirect_close(target: isize) -> bool {
        let mut found: Vec<HWND> = Vec::new();
        // SAFETY: son ventanas de este mismo hilo y `found` vive durante la llamada.
        unsafe {
            EnumThreadWindows(GetCurrentThreadId(), Some(collect), &raw mut found as LPARAM);
            !found.is_empty()
                && found.iter().all(|&window| {
                    SetWindowSubclass(window, Some(on_message), SUBCLASS_ID, target as usize) != 0
                })
        }
    }
}
