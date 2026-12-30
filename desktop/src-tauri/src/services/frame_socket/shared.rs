//! Vista de lectura propia. Ningún objeto COM sale del hilo de WebView2.
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, ICoreWebView2_17, ICoreWebView2Environment12,
};
use windows_core::{HSTRING, Interface};
use windows_sys::Win32::System::Memory::{
    FILE_MAP_READ, MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile, UnmapViewOfFile,
};

pub(super) struct Ring {
    view: MEMORY_MAPPED_VIEW_ADDRESS,
    size: usize,
    slots: usize,
    next: usize,
}

// SAFETY: la vista pertenece al proceso y se puede desmapear en cualquier hilo.
// Solo el consumidor del socket la lee y nunca se presta al resto del programa.
unsafe impl Send for Ring {}

impl Drop for Ring {
    fn drop(&mut self) {
        // SAFETY: la vista es única, creada por MapViewOfFile y no nula.
        unsafe {
            UnmapViewOfFile(self.view);
        }
    }
}

impl Ring {
    pub(super) fn take(&mut self, slot: usize) -> Option<Vec<u8>> {
        if slot != self.next || slot >= self.slots {
            return None;
        }
        let mut bytes = vec![0; self.size];
        // SAFETY: tamaño y número de espacios los fija Rust al mapear la vista.
        // El productor espera el ok antes de reutilizar el espacio. Copiamos a
        // memoria propia sin construir referencias a la memoria del WebView.
        unsafe {
            let source = self.view.Value.cast::<u8>().add(slot * self.size);
            std::ptr::copy_nonoverlapping(source, bytes.as_mut_ptr(), self.size);
        }
        self.next = (slot + 1) % self.slots;
        Some(bytes)
    }
}

pub(super) async fn open(
    webview: tauri::Webview,
    port: u16,
    size: usize,
    slots: usize,
) -> Option<Ring> {
    let len = size.checked_mul(slots)?;
    let (send, recv) = tokio::sync::oneshot::channel();
    webview
        .with_webview(move |view| {
            // SAFETY: COM se usa en el hilo de la vista. El identificador prestado
            // se usa mientras vive buffer. MapViewOfFile mantiene su propia vista.
            let create = || unsafe {
                let env: ICoreWebView2Environment12 = view.environment().cast().ok()?;
                let core: ICoreWebView2_17 = view.controller().CoreWebView2().ok()?.cast().ok()?;
                let buffer = env.CreateSharedBuffer(len as u64).ok()?;
                let mut handle = Default::default();
                buffer.FileMappingHandle(&mut handle).ok()?;
                let view = MapViewOfFile(handle.0, FILE_MAP_READ, 0, 0, len);
                if view.Value.is_null() {
                    return None;
                }
                let ring = Ring {
                    view,
                    size,
                    slots,
                    next: 0,
                };
                let info = HSTRING::from(format!(r#"{{"tobbyExport":{port},"size":{size}}}"#));
                core.PostSharedBufferToScript(
                    &buffer,
                    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE,
                    &info,
                )
                .ok()?;
                Some(ring)
            };
            let _ = send.send(create());
        })
        .ok()?;
    recv.await.ok()?
}
