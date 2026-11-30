# Rendimiento del backend Rust · 27 de noviembre de 2026

Revisión hecha con el método de dos checklists de Rust leídas (no instaladas): «coke-rust-performance-optimization» (medir primero, el cambio más pequeño y seguro, sin `unsafe`, comparar antes y después) y «rust-skills» de leonardomso (reglas de async, asignaciones y perfil de release). Objetivo de Tobby: fluido en un PC de 4 GB, sobre todo al codificar en vivo y al exportar.

## Medido

Banco aparte (`core-db` real, 5000 eventos de codificación, este equipo, compilado en release):

| Operación | Hoy (journal `DELETE`, `synchronous` FULL) | Con `journal_mode=WAL` |
|---|---|---|
| Guardar 1 cambio (promedio de 100) | **24,0 ms** | **1,4 ms** |
| Guardar 5000 de una vez | 571 ms | 155 ms |
| Abrir y leer 5000 | 87 ms | 88 ms |

Comprobado con Clippy (`await_holding_lock`, `await_holding_refcell_ref`): ningún candado se retiene a través de un `.await`.

## Hallazgos, por impacto

| # | Qué | Por qué pesa | Evidencia |
|---|---|---|---|
| 1 | **Cada guardado de la base cuesta ~24 ms y corre en el hilo principal** | Los comandos de Tauri sin `async` se ejecutan en el hilo de la ventana. Los de la base (`workspace_db_apply`, `put`, `remove`, `get_all`, `open`) son síncronos y cada uno es una transacción con sincronización a disco completa. Al codificar en vivo, cada evento es un tirón de la interfaz | Medido arriba; `workspace_databases.rs` |
| 2 | **Copiar y mover archivos en el hilo principal** | `copy_file` y `move_path` son síncronos y se usan para videos (importar al proyecto, contenedores). Copiar un partido de 1–3 GB congela la ventana varios segundos (no medido en la app) | `file_system.rs:167`, `organizer-service.utils.ts:67`, `export-container.service.ts:217` |
| 3 | Reparar y quitar proyectos en el hilo principal | `repair_workspace`, `restore_workspace_repair_backup`, `remove_workspace_folder` síncronos | `workspace_files.rs` |
| 4 | Un solo candado para todas las bases abiertas | `state.workspaces()` es un `Mutex` del mapa entero: el Explorador y el organizador se esperan entre sí | `workspace_databases.rs` (`with_store`) |
| 5 | Exportación cuadro a cuadro sin solapar | Cada cuadro espera el «ok» de FFmpeg antes de que el webview mande el siguiente (`frame_socket.rs`); el render y la escritura no se solapan. La auditoría del 11/11 midió 211 s para exportar 60 s | `frame_socket.rs:71-100` (no medido aquí) |
| 6 | Sin perfil de release propio | `Cargo.toml` no tiene `[profile.release]`: LTO apagado y 16 unidades de código | `Cargo.toml` |
| 7 | Menores | Lectura de archivos con `std::fs` dentro de tareas async (segmentos HLS, partes de clips); una copia por celular de cada cuadro Live (10 fps × ~30 kB); `prepare` en vez de `prepare_cached` en SQLite | `communication.rs`, `documents.rs` |

Lo que está bien: el bombeo de cuadros de la captura reutiliza su búfer, la escritura de cada cuadro exportado ya va a `spawn_blocking`, los envíos de la sala tienen tiempo límite y canales acotados, y no hay candados retenidos en `.await`.

## Optimizaciones propuestas (de más a menos rentable)

1. **WAL en la base del proyecto** (17× más rápido por guardado, medido). Cambio pequeño en `DocumentStore::init` (`PRAGMA journal_mode=WAL; synchronous=NORMAL`). **Riesgo a resolver antes:** WAL deja `documents.sqlite3-wal` y `-shm` al lado; todo lo que copie la base (reparar, copia de seguridad, restaurar) tiene que hacer `PRAGMA wal_checkpoint(TRUNCATE)` antes o copiar los tres archivos. Es una decisión de formato del proyecto: requiere aprobación.
2. **Comandos de base y de archivos como `async` + `spawn_blocking`** (1, 2 y 3): la ventana deja de congelarse aunque la operación tarde. Riesgo: hay que conservar el orden de los guardados (hoy lo garantiza el hilo único); el candado por proyecto lo mantiene.
3. **Candado por proyecto** en vez de uno global (4).
4. **Exportación con 2–3 cuadros en vuelo** (5): antes, medir cuánto del tiempo es render y cuánto es escritura.
5. **Perfil de release** (6): `lto = "thin"`, `codegen-units = 1`, `strip = true`. Medir con la exportación de referencia antes y después; `panic = "abort"` solo si se acepta perder los mensajes de pánico.

Nada de esto se aplicó: es la línea base para decidir. Banco reproducible en el área temporal de la sesión (`banco-sqlite`, compila contra `crates/core-db`).
