# Pruebas de servicios y pendientes por corregir · 11 de noviembre de 2026

Estado de los servicios de Tobby después de la auditoría de rendimiento y de las pruebas manuales del 11 de noviembre. **En las pruebas de esta jornada no se corrigió nada**: solo se midió y se documentó. Los cambios de rendimiento, cámara y grabación hechos antes ese mismo día se listan al final; ninguno tiene commit todavía.

## Cómo se probó

- **Equipo:** Ryzen 5 3500U (4 núcleos, 8 hilos), Radeon Vega 8 integrada, 8 GB instalados (5,95 GB utilizables; normalmente quedan 0,5–1,4 GB libres con otras aplicaciones abiertas), SSD NVMe, pantalla 1920×1080 a 60 Hz con escala 150 %.
- **Versión:** compilación release de `target/release/app.exe` con todos los cambios del día.
- **Método:** la app real, controlada por depuración remota de WebView2. Los diálogos de archivos se simularon. Lo que no tiene botón en la interfaz se probó llamando a sus comandos de Rust. Se usaron archivos de prueba propios: CSV, XML, MPEG-2, video truncado, PNG y una base dañada a propósito. Los datos de la app se restauraron al terminar.
- **Pruebas automáticas:** 30 archivos y 445 pruebas de Angular aprobadas; 36 pruebas de Rust (`cargo test -p app`) aprobadas; build de producción aprobado (472,60 kB iniciales).

## Resultado de las pruebas

| Función | Resultado | Evidencia |
|---|---|---|
| Importar eventos CSV | ✅ Funciona | 5 de 5 eventos; notas con comas y comillas intactas |
| Importar eventos XML | ✅ Funciona | 3 eventos, etiquetas y códigos de `ROWS` (incluido uno sin eventos) |
| Rechazo de CSV inválidos | ✅ Funciona | CSV de totales: "Falta la columna 'start'"; fin antes del inicio: "Codigo o intervalo invalido en registro 1" |
| Deshacer y rehacer una importación | ✅ Funciona | 13 → 8 → 13 eventos |
| Unir secuencias | ✅ Funciona, con salvedad | 2 secuencias con dos códigos alternados; con todos los códigos del proyecto, 0 (ver pendientes) |
| Crear recortes del filtro | ✅ Funciona, con salvedad | 13 recortes con márgenes correctos; solo se ven en Exportar (ver pendientes) |
| Convertir video no compatible | ✅ Funciona | MPEG-2 → `*-convertido.mp4` junto al original; se reproduce |
| Cancelar una conversión | ✅ Funciona | Borra el parcial, no deja FFmpeg vivo, muestra "Conversión cancelada" |
| Validaciones de conversión | ✅ Funciona | Rechaza destino existente, reemplazar el original y origen inexistente |
| Dibujo de imagen con archivo real | ✅ Funciona | PNG visible sobre el video (captura revisada) |
| Miniaturas del catálogo | ✅ Funciona | 71 de 71 generadas; las fuera de vista se cargan al desplazarse (`loading="lazy"`) |
| Presentación | ⚠️ Funciona, con fallo | Entra a pantalla completa; Escape deja la capa abierta (ver pendientes) |
| Novedades | ✅ Funciona | Abre y cierra |
| Menú nativo | ✅ Funciona | Novedades, Deshacer, Rehacer y Añadir vídeo, activados desde Windows |
| Reparar proyecto (comando) | ✅ Funciona | Quita lo dañado, conserva el resto, crea `documents-backup.sqlite3`, informa el progreso |
| Restaurar copia de proyecto (comando) | ✅ Funciona | Restaura solo documentos válidos y guarda antes la versión actual |
| Respaldo y restauración de preferencias (comando) | ✅ Funciona | 4 documentos, restauración idéntica; rechaza archivos inválidos |
| Compartir en vivo | ⚠️ Funciona, no concluyente | Emparejamiento, rechazo de código incorrecto, eventos y aviso de cierre llegan por IP de red y por 127.0.0.1. En 2 de 5 corridas un cliente de prueba no recibió eventos; causa no determinada |
| Cámara y grabación | ✅ Funciona | Webcam 1280×720; MP4 H.264 con duración y cps correctos |
| Cierre de la app | ❌ Falla a veces | 4 de unos 14 cierres no terminaron el proceso (ver pendientes) |

## Pendientes por corregir

Prioridad: **P1** afecta el uso normal o puede perder trabajo; **P2** molesta o confunde; **P3** detalle.

| # | Problema | Evidencia medida | Dónde | Impacto en este PC | Propuesta | Prioridad |
|---|---|---|---|---|---|---|
| 1 | **La app a veces no se cierra** | 4 de ~14 cierres. El registro muestra dos variantes: (a) con la ventana minimizada, el aviso de cierre no llega a Tauri (no hay `CloseRequested`); (b) al restaurarla llegan `CloseRequested`, `Destroyed` y `ExitRequested`, pero nunca `Exit`. El proceso queda vivo, sin ventana y sin WebView2, con el hilo principal esperando mensajes de Windows (`GetMessageW`, visto con Frida) | `desktop/src-tauri/src/lib.rs` (bucle de Tauri); registro en `%LOCALAPPDATA%\com.tauri.dev\logs\cierre.log` | Un proceso fantasma por cada cierre fallido; el usuario debe cerrarlo con el Administrador de tareas | Reproducir con la ventana minimizada; revisar qué impide terminar el bucle tras `ExitRequested` (tareas de Tokio, menú nativo, WebView2). Como protección, forzar la salida unos segundos después de `ExitRequested` | P1 |
| 2 | **Un solo documento dañado impide abrir el proyecto, sin aviso** | Una fila con JSON inválido hace fallar la lectura de todos los dibujos ("json: key must be a string"). "Abrir proyecto" no cambia de proyecto y no muestra nada | `crates/core-db/src/documents.rs:173` (`get_all` falla entero); `app.ts:84` (`open`) | Pérdida aparente del proyecto | Avisar del error y ofrecer reparar; leer omitiendo las filas dañadas | P1 |
| 3 | **Reparar y restaurar no tienen botón** | Los comandos funcionan, pero nada en la interfaz los llama | `organizer.service.ts:377` (`repairWorkspace` sin llamador); `action-popups.model.ts:47` | Un proyecto dañado no se puede recuperar desde la app | Conectar el aviso de reparación al fallo de apertura (punto 2) | P1 |
| 4 | **Videos truncados se aceptan como completos** | Un MP4 cortado (300 KB de 103 MB) declara 120 s: la secuencia dura 2:00 y el video se congela sin aviso. Convertirlo termina "con éxito" en 1,3 s con 0,2 s de video | `media.rs:93` (`probe` usa la duración declarada); `media_process.rs:134` (éxito sin comprobar la salida) | Partido "importado" pero inservible, sin explicación | Comprobar que el archivo es legible hasta el final; comparar la duración convertida con la esperada | P1 |
| 5 | **La exportación traba la interfaz** | 7,3–10,5 s de tareas largas cada 20 s mientras exporta; peor cuadro 233 ms | `export-frame-renderer.ts:136` (dibujo y `readPixels` en el hilo de la interfaz) | La app se traba si se trabaja mientras exporta | Lectura de píxeles asíncrona y ceder el turno a la interfaz; después, un Worker con OffscreenCanvas | P1 |
| 6 | **FFmpeg ocupa ~500 MB al exportar** | Pico 501 MB; con `-threads 4`, 305 MB, misma velocidad y calidad −0,03 dB | `export.rs:129` | Mucha memoria con ~1 GB libre | Agregar `-threads 4` (medido, no aplicado; el archivo deja de ser idéntico bit a bit) | P1 |
| 7 | **Convertir es lento y parece congelado al inicio** | 0,32× tiempo real en 1080p (90 min ≈ 4,7 h); la barra se queda en 0 % unos 8 s | `video_conversion.rs:18` (`libx264 veryfast crf 20`) | Convertir un partido es poco práctico | Probar el codificador por hardware de AMD (`h264_amf`) o un preset más rápido; mostrar "Preparando…" en vez de 0 % | P2 |
| 8 | **Recortes y secuencias unidas no se ven en el selector** | Se guardan como tipo `video` y solo aparecen en Exportar | `app.ts:108` (`timelines()` filtra por codificación) | El usuario cree que no pasó nada | Mostrarlos en una lista propia o permitir abrirlos | P2 |
| 9 | **"Unir" siempre da 0 si un código no tiene eventos** | Usa todos los códigos en orden estricto | `app.ts:140` | Botón que parece no funcionar | Elegir los códigos a unir, o ignorar los que no tienen eventos | P2 |
| 10 | **Reimportar duplica eventos sin avisar** | Importar dos veces el mismo CSV dejó 5 eventos repetidos | Importación en `coding.service.ts` | Datos duplicados silenciosos | Detectar duplicados y preguntar | P2 |
| 11 | **Crear un proyecto en una ruta inválida no avisa** | Elegir un archivo como carpeta: no hace nada y no muestra mensaje | `organizer.service.ts` (creación de proyecto) | Confusión | Mostrar el motivo | P2 |
| 12 | **Presentación: Escape deja la capa abierta** | Escape quita la pantalla completa, pero la capa de presentación sigue; hay que pulsar "Presentación" otra vez. El video ocupa 676×380 de 1280×700 | `showcase.service.ts`, `playback-panel.component.ts` | Estado a medias; video pequeño | Cerrar la capa con Escape; dar más espacio al video | P2 |
| 13 | **Arranque en frío lento de FFmpeg** | Primer `probe_media` 14,3 s y primer reempaquetado 6,7 s; después 0,16 s y 0,4 s. Los binarios pesan 228 MB cada uno | `desktop/src-tauri/binaries/` | Primera importación o grabación lenta | Usar una build reducida de FFmpeg | P2 |
| 14 | **El proceso GPU usa más memoria al exportar** | 428 → 535 MB de promedio con los cambios del día | Exportación | En la Vega 8 sale de la misma RAM | Investigar qué retiene (texturas o cuadros) | P2 |
| 15 | Mensajes en inglés o sin tildes | "Close Alt+F4" en el menú; "Backup name mismatch…", "Backup file does not exist…"; "Codigo o intervalo invalido" | `menu-bar.service.ts:31`; `local_storage.rs:100`; `coding.rs:106` | Detalle | Traducir y corregir | P3 |
| 16 | Restaurar con el proyecto abierto | El comando no lo impide y la interfaz no se actualiza (la interfaz cierra y reabre al usarlo desde el servicio) | `workspace_files.rs:43` | Bajo | Rechazar si el proyecto está abierto | P3 |
| 17 | Respaldo de preferencias sin botón | Solo existe el comando | `local-storage.service.ts` | Bajo | Agregar a ajustes | P3 |
| 18 | Compartir en vivo: cierre abrupto y prueba real pendiente | El cliente recibe código 1006 sin trama de cierre; falta probar con dos dispositivos | `communication.rs:97` | Bajo | Enviar trama de cierre; probar en red real | P3 |
| 19 | Código muerto | `coding-event.utils.ts` no lo importa nadie | `core/services/coding/utils/` | Ninguno | Borrarlo o usarlo | P3 |
| 20 | Grabación en VP8: cps incorrectos | Solo en equipos sin H.264: duración bien, cps 1000 | `recording.service.ts:32` | Ninguno en este PC | Calcular los cps desde los cuadros | P3 |
| 21 | SQLite síncrono en el hilo principal | Hasta 135 ms por operación (`workspace_db_put`, `local_storage_put`) | `workspace_databases.rs:72` | Pausas breves posibles | Volver asíncronos los comandos | P3 |
| 22 | **Tres formas distintas de aplicar cambios** | El inspector usa el botón "Aplicar propiedades", pero sus dos casillas se aplican al instante (dos modos en el mismo panel). Opciones del lienzo y Exportar aplican al soltar cada control. El panel de codificación aplica al momento con enlace directo (`ngModel`). Nexus usa en todos sus controles un solo protocolo: inicio, vista previa en vivo y fin, con un único paso de deshacer y guardado también al perder el foco o al cerrarse | `annotation-inspector.component.ts:27`; `canvas-options.component.ts`; `export-panel.component.ts`; `coding-pad.component.html` | El usuario no sabe cuándo se guarda un cambio; si cambia de dibujo sin pulsar "Aplicar", pierde lo editado | Un control base común con el protocolo inicio, vista previa y fin | P2 |
| 23 | **Cuatro formatos de tiempo y duración redondeada** | Reproductor `00:00:00` (con cuadros); Exportar `0:07`; lista de dibujos `0.00–5.00`; tabla de eventos e inspector en segundos sin formato (`9.5`). Exportar redondea (6,5 s → 0:07) y Nexus trunca (→ 0:06) | `playback.utils.ts:13`; `export-panel.component.ts:39`; `annotation-list.component.ts:57`; tabla de eventos en `app.html` | El mismo instante se lee distinto en cada pantalla | Una utilidad de formato de tiempo común (como los pipes `duration` y `timeFormat` de Nexus) | P2 |
| 24 | **Unidades mezcladas y deslizadores sin valor visible** | El inspector usa porcentajes (escala 1–1000 %); los deslizadores del chroma usan fracciones (0,02–0,6) y no muestran el número, así que no se puede leer ni escribir un valor exacto. Nexus muestra el número junto al deslizador, con unidad y decimales | `canvas-options.component.ts` (Parecido y Borde) | Ajustes del chroma a ciegas | Mostrar y permitir escribir el valor; unificar unidades | P2 |
| 25 | **Ninguna pantalla muestra vista previa al editar valores** | Solo arrastrar sobre el lienzo previsualiza. En Nexus, todos los controles previsualizan mientras se ajustan | Inspector, Opciones del lienzo | Hay que aplicar para ver el resultado | Incluido en el control base del punto 22 | P2 |
| 26 | **Color sin transparencia** | `<input type="color">` no permite elegir transparencia. El inspector conserva la que ya tenía el dibujo, pero no se puede cambiar. El color de Nexus la admite | Inspector de dibujos y panel de codificación | El rectángulo nace con relleno negro opaco y no hay cómo aclararlo | Selector de color con transparencia | P2 |
| 27 | **Atajos escritos como texto libre** | En Nexus se capturan las teclas pulsadas. En Tobby se escriben a mano ("Por ejemplo Ctrl+1"), y el analizador ignora sin avisar lo que no entiende: "Mayús+A" o "Ctlr+1" quedan como "A" y "1". Solo se compara con los atajos del mismo panel, no con los globales (espacio, Ctrl+Z, Ctrl+D) | `coding-pad.component.html:183`; `core/libs/shortcuts.ts:38`; `coding-pad.service.ts:330` | El atajo funciona distinto de lo que se ve, o choca con reproducir o deshacer | Capturar la tecla pulsada; validar y comparar con los atajos globales | P2 |
| 28 | **La posición X/Y de un dibujo no se puede escribir** | Solo se mueve arrastrando. Nexus tiene un control de posición X/Y (`positional`). En Tobby, "Punto de anclaje" es solo una casilla para mostrarlo | Inspector de dibujos | Imposible colocar dibujos con precisión o alinearlos | Campos X/Y en el inspector | P2 |
| 29 | **No se pueden soltar archivos desde Windows** | Ninguna pantalla acepta videos ni XML/CSV arrastrados. Nexus tiene `drop-zone` | Toda la app | Importar es más lento | Zona de soltar para videos y eventos | P2 |
| 30 | **No hay controles compartidos** | No existen `shared/components`, `shared/modules` ni pipes: cada panel repite sus controles. Los formularios de opciones se escriben a mano; en Nexus se generan desde la definición de cada opción (`group-box-form`) | `frontend/src/app/shared` (solo un modelo) | Arreglos repetidos en cada panel; las pantallas de transiciones y variables de texto costarán más | Biblioteca mínima de controles y un generador de formularios de opciones | P2 |
| 31 | Números sin cambio con la rueda del ratón | Ningún campo numérico responde a la rueda; en Nexus, todos | Inspector, Opciones del lienzo | Detalle de comodidad | Incluido en el control base | P3 |
| 32 | Desplegables sin vista previa ni favoritos | Nexus muestra el efecto al pasar el ratón por cada opción y permite marcar favoritas | Todas las listas desplegables | Detalle | Incluido en el control base | P3 |
| 33 | Menú contextual sin usar | El servicio `ContextMenuService` existe, pero ninguna pantalla lo usa (no hay clic derecho) | `context-menu.service.ts` | Acciones solo por botones | Conectarlo a dibujos, eventos y secuencias | P3 |

### Hipótesis sin confirmar

- Al cambiar de proyecto, la memoria JS crece ~0,25 MB cada vez (8,9 → 9,2 → 9,4 MB), igual con y sin los cambios.
- El arranque llegó a 13–26 s con la memoria del sistema casi llena (con memoria libre, 1,2–2 s).

### Funciones que faltan (no son fallos)

- La cámara no alimenta el reproductor ni la línea de tiempo: el análisis en vivo no funciona de punta a punta.
- La línea de tiempo gráfica de codificación y dibujos ya muestra miniaturas y forma de onda y se probó en Tauri con video y audio. La captura muestra el tiempo de grabación y el archivo terminado se incorpora como secuencia. El análisis de cámara en vivo dentro del reproductor sigue siendo otra función pendiente (`capture-canvas`).
- No hay cliente propio de Tobby para "Compartir en vivo".
- No hay inicio de sesión: solo funciona el perfil local.

## Comparación con Nexus: pantallas y carpetas que faltan

Comparación de `frontend/src/app` con la referencia `Documents\metrica-nexus-research\reconstructed\src\app` (solo nombres de carpetas y archivos). De 36 carpetas de Nexus que no existen en Tobby, estas son faltas reales:

| Carpeta de Nexus | Qué hace | Prioridad |
|---|---|---|
| `flexible-layout` → paneles `coding-timeline`, `annotation-timeline`, `capture-timeline` | Tobby usa un panel conjunto con carriles de codificación y dibujos y otro carril en Captura. Incluye miniaturas, forma de onda, zoom, edición de intervalos y límites del tramo de reproducción. La cámara en vivo dentro del reproductor pertenece a `capture-canvas`; todavía no hay líneas de tiempo independientes para Live y cola de exportación. | Parcial |
| `flexible-layout` → panel `capture-canvas` | La cámara en vivo como lienzo para codificar y dibujar (análisis en vivo) | P1 |
| `organizer` | Árbol de carpetas y secuencias con color, nombre editable y visibilidad. Tobby tiene el servicio, pero solo muestra una lista desplegable (por eso los recortes no se ven, pendiente 8) | P1 |
| `options` → `effect-transition`, `text-variables`, `coding-options` | Editar transiciones de entrada, salida y bucle; insertar variables de texto; opciones de codificación. El motor de transiciones existe, pero no hay pantalla | P2 |
| `explorer` | Explorador de proyectos: búsqueda, sesiones y soltar archivos | P2 |
| `home` + `startup-window` | Pantalla de inicio con proyectos recientes | P2 |
| `login` | Inicio de sesión (servicio *user* de la Fase 8) | P2 |
| `update-app` | Actualización automática | P3 (necesaria para distribuir) |
| `export-video-settings` → compositor de nombres | Armar el nombre del archivo exportado con fichas | P3 |
| `showcase` → gestos y lista lateral | Gestos táctiles y lista de elementos en la presentación | P3 |
| `sharing` | Icono de estado de la conexión en vivo | P3 |

Ya cubiertas en Tobby con otro nombre: el sistema de paneles (`features/layout`), los ajustes, la cola y el historial de exportación (`features/export`), la descripción del clip (Opciones del lienzo), el chroma key y las opciones de dibujo (Opciones del lienzo e inspector), y las utilidades (`core/utils`, `core/libs`).

Excluidas a propósito, según `services-pendientes.md`: `docsbot-widget`, `take-the-tour`, `play3-to-nexus`, `home-mobile`, `core/mobile`, `core/tools` (Sentry), `development` y las opciones de tracking.

Entre los servicios también faltan `user` y `module-manager` de la Fase 8, y la revisión de `chroma-key`.

## No probado

- 1080p real con cámara: la webcam llega a 720p y la salida de OBS estaba en 720p.
- iPad con Camo (falta instalar Camo Studio).
- Compartir en vivo entre dos dispositivos.
- Un PC con 4 GB físicos y disco HDD.
- Cobertura de pruebas en porcentaje (requiere instalar `@vitest/coverage-v8`).

## Cambios aplicados el 11 de noviembre (sin commit)

1. El reloj de reproducción dibuja a 60 Hz (margen de 2 ms): cuadros perdidos de 17 % a 0 %.
2. Mano alzada: un solo redibujo por cuadro (`RenderEngine.requestRender`).
3. Grabación: bloques como bytes crudos en vez de arreglo JSON.
4. Exportación con dibujos por WebSocket local (`frame_socket.rs`): 3,7× más rápida; el renderer de WebView2 pasa de 3,3 GB a 175 MB.
5. Cámara: pide 1920×1080 a 30 cps como preferencia.
6. Grabación en H.264 con bitrate según la resolución, y reempaquetado a MP4 al terminar (antes las grabaciones quedaban con duración 0).
7. Registro temporal de cierre siempre activo (`lib.rs:21`), para diagnosticar el pendiente 1.

## Correcciones posteriores a esta auditoría

Esta sección registra avances sin alterar las mediciones originales de arriba. Una prueba automática valida el código indicado; los fallos intermitentes y de rendimiento requieren repetir la medición en la app real antes de darse por cerrados.

| Pendiente | Estado actual | Comprobación |
|---|---|---|
| 1 · Cierre intermitente | Parcial: salida de emergencia 8 s después de `ExitRequested` sin ventanas. Falta reproducir la variante minimizada y medir 20 cierres | Compilación Rust |
| 2–3 · Proyecto dañado, reparación y restauración | Aviso de error, botón de reparar y botón de restaurar la copia creada. La reparación sigue creando respaldo antes de descartar filas dañadas | Test de DB y build Angular; falta prueba manual de ambos botones |
| 4 · Video truncado | `ffprobe` revisa paquetes cerca del final; conversión rechaza una salida demasiado corta | Test Rust con MP4 real truncado |
| 5 · Exportación bloquea interfaz | Lectura WebGL2 con buffer de píxeles y sincronización asíncrona; falta medición en WebView2 con video real | Build Angular |
| 6 · Memoria de FFmpeg | `-threads 4` en exportación | 6 tests Rust de exportación; falta medir pico de memoria |
| 14 · Memoria GPU | El contexto WebGL temporal de exportación se libera al terminar cada secuencia; falta repetir la medición de memoria GPU | Build Angular |
| 7 · Conversión | Barra muestra «Preparando la conversión…» hasta recibir progreso. La velocidad de conversión sigue pendiente | Build Angular |
| 8–11 · Secuencias, unión, duplicados y ruta inválida | Selector incluye recortes; unión ignora códigos sin eventos; reimportación pide acción explícita; creación informa error | Tests Angular y build; falta prueba manual |
| 12 · Escape en presentación | Escucha salida de pantalla completa y cierra presentación; lienzo ocupa más espacio | Build Angular; falta prueba manual |
| 15, 19, 20, 23, 24, 26–29, 31 | Mensajes traducidos; archivo muerto retirado; cps VP8 corregidos desde paquetes; tiempos compartidos y truncados; chroma con valor numérico; color con opacidad y X/Y; atajos capturados y validados; soltar archivos conectado; rueda en los campos numéricos del inspector y del lienzo | Tests de Rust y Angular, build; faltan comprobaciones manuales de interfaz |
| 17 · Preferencias | Botones de respaldo y restauración | Build Angular; falta prueba manual |
| 22 · Edición de propiedades | El inspector guarda los campos válidos al perder el foco para evitar perderlos al cambiar de control. Sigue pendiente el protocolo común con vista previa y un solo paso de deshacer | Build Angular |

Siguen abiertos **13, 16, 18, 21, 25, 30, 32–33** y el resto del punto **22**, la prueba visual/medición de las correcciones parciales, las funciones y pantallas faltantes, y los casos indicados en «No probado». El tracking sigue reservado para la fase final del proyecto.

### Prueba manual posterior en Tobby (11 de noviembre)

Proyecto temporal: `%TEMP%\\tobby-manual-qa-20261111`. Se abrió la app de desarrollo real en WebView2; estas acciones no usaron un proyecto del usuario.

- Se creó una secuencia vacía y se dibujó un rectángulo con un gesto. Apareció en la lista y en el lienzo.
- Escribir X = 0,8 en el inspector y aplicar desplazó el rectángulo a la derecha. La opacidad del borde ajustada a 40 % se guardó al salir del formulario. Después de recargar la app, el dibujo y ambos valores seguían allí.
- Presentación ocupó más espacio para el lienzo. Escape cerró la capa y devolvió el botón a «Presentación».
- Un cierre normal desde la X terminó el proceso de `app.exe` en esta corrida. Esto no resuelve la incidencia intermitente del pendiente 1; faltan ciclos con ventana minimizada.
- Una fila JSON inválida insertada únicamente en el proyecto temporal impidió abrirlo y la ventana mostró el error y el botón «Reparar y abrir proyecto». La ejecución del botón y su restauración no se probaron: la ventana quedó minimizada antes de pulsarlo y el usuario no podía restaurarla en ese momento. El proyecto temporal conserva la fila dañada y una copia anterior a la corrupción para retomar esta prueba.
- La interfaz sigue mezclando idiomas: la secuencia nueva apareció como «New coding sequence» y el detalle de JSON inválido se mostró en inglés. El punto 15 sigue abierto en esos casos.

### Controles compartidos (`core/components/controls`)

Controles reutilizables con un único protocolo de edición (`edit-event.ts`): `start` al empezar el gesto, `preview` mientras se ajusta (el cambio se ve sin guardarse), `end` al soltar, pulsar Enter, salir del campo o dejar de girar la rueda, y `cancel` con Escape o al cerrar una lista sin elegir. Quien escucha guarda una sola vez, en `end`, así cada gesto es un paso de deshacer. Metrica tiene una biblioteca equivalente en `shared/modules/controls`; se tomó solo como referencia del protocolo.

| Control | Qué hace |
|---|---|
| `app-number-field` | Número con unidad y deslizador opcional; rueda con guardado diferido (400 ms); ajusta al rango al guardar; texto inválido no se aplica |
| `app-color-field` | Color con opacidad (0–100 %) y muestra cuadriculada |
| `app-position-field` | X/Y juntas |
| `app-select-field` | Lista con vista previa al pasar el ratón o con flechas, favoritas opcionales y teclado completo (combobox accesible) |

Uso actual:

- **Inspector:** todos los valores con vista previa en el lienzo (`DrawingSessionService.previewItem`), sin escribir en la base hasta terminar. Se quitó el botón «Aplicar propiedades». Un gesto que empieza en un dibujo se guarda en ese dibujo aunque la selección cambie antes del `blur`.
- **Chroma key:** Parecido y Borde en %, con vista previa en el video (`previewChromaColors`) y un paso de deshacer al soltar.
- **Exportar:** los cinco desplegables usan `app-select-field`; el resumen muestra el efecto de la opción bajo el ratón. Tamaño y cuadros por segundo admiten favoritas (se guardan en los ajustes de exportación).

Con esto quedan resueltos en código **22** (salvo el panel de codificación, que sigue con `ngModel`), **25**, **31** y **32**, y avanzan **24**, **26**, **28** y **30**. Falta el generador de formularios de opciones (como `group-box-form` de Metrica), que se hará con las pantallas de transiciones y variables de texto.

### Prueba manual: reparar proyecto y exportar con video real (11 de noviembre, tarde)

App de desarrollo (`target/debug/app.exe` + `ng serve`) controlada por depuración remota; diálogos simulados. Proyecto temporal `%TEMP%\tobby-manual-qa-20261111`, devuelto a su estado dañado antes de probar.

| Prueba | Resultado |
|---|---|
| Abrir el proyecto con una fila JSON inválida | ✅ Muestra «No se pudo abrir el proyecto: json: key must be a string…» y el botón «Reparar y abrir proyecto» |
| Reparar y abrir | ✅ Abre el proyecto con su secuencia y su dibujo; crea `documents-backup.sqlite3` (3 filas, con la dañada) y muestra «Restaurar copia anterior a la reparación» |
| Restaurar copia anterior | ✅ «Copia anterior restaurada.»; reabre con los 2 documentos válidos y la fila dañada queda solo en la copia |
| Ruta inválida o inexistente | ❌→✅ Ofrecía reparar ante cualquier error de apertura (incluido «os error 123»). Corregido en `app.ts`: solo se ofrece si el archivo existe |
| Exportar video real con dibujos | ✅ `primera Parte_Video.mp4` (60,4 s, 1916×834, 30 cps, H.264): salida de 1811 cuadros y 60,37 s; el rectángulo aparece a los 3 s y ya no está a los 10 s (intervalo 1–6 s). Calidad elegida con el desplegable nuevo |
| Interfaz durante el export (pendiente 5) | ✅ 3 tareas largas en total (386 ms, la peor de 250 ms) en todo el export; antes eran 7,3–10,5 s cada 20 s |
| Velocidad del export | ⚠️ 529 s para 60 s (0,11× tiempo real) en build **debug** con el servidor de desarrollo; falta medir en release |
| Inspector con los controles nuevos | ✅ Arrastrar la opacidad muestra el dibujo translúcido sin tocar la base; al soltar se guarda, y un solo Ctrl+Z vuelve al valor anterior. El «%» se cortaba en el panel angosto: corregido |

Pendientes de esta prueba: medir la velocidad en release, exportar con audio (viene desactivado por defecto) y repetir la medición de memoria (6 y 14).

### Export con video real en release (11 de noviembre, noche)

`target/release/app.exe` compilado con `cargo build --release --features tauri/custom-protocol` (sin esa característica el ejecutable de release **no** incrusta `frontend/dist` y carga `localhost:4200`; se verificó que el exe contiene `main-S2P7RCI6.js`). Mismo video y ajustes que en la prueba de desarrollo (video y dibujos, 1916×834, 30 cps, calidad Media, H.264, sin audio).

| Medida | Debug | Release |
|---|---|---|
| Tiempo para 60,4 s de video | 529 s (0,11×) | **211 s (0,28×, ~8,6 cuadros/s)** |
| Tareas largas de la interfaz | 3 (386 ms) | 72 (6,4 s en total, la peor 116 ms ≈ 3 % del tiempo) |
| FFmpeg | — | pico 232 MB, promedio 224 MB |
| Procesos WebView2 (todos) | — | pico 536 MB, promedio 493 MB |
| app.exe | — | pico 86 MB |
| Total | — | pico 844 MB |

La salida tiene 1811 cuadros y dura 60,37 s; el dibujo sale con la opacidad editada (45 %). Con la interfaz ya no hay bloqueos de segundos (antes eran 7,3–10,5 s cada 20 s), pero en release la exportación es más rápida y aparecen más pausas cortas, menores de 120 ms.

Cuidados al leer: el video es 1916×834, no 1080p, así que la memoria de FFmpeg no se compara directamente con los 501 MB anteriores (1080p, sin `-threads 4`); WebView2 suma también procesos de otras aplicaciones si hay alguna abierta. Para el objetivo de 4 GB, el pico total de unos 850 MB es razonable; falta repetir con un partido real de 1080p y con audio.

Los diálogos de archivos en release se respondieron interceptando `fetch` hacia `ipc.localhost` (cabecera `Tauri-Response: ok`), porque `__TAURI_INTERNALS__.invoke` no se puede reemplazar.

### Componentes generales (`core/components`), con la lógica de Metrica

Mismas funciones que los de Metrica, con estilo y textos de Tobby. Los servicios ya existían; faltaban las pantallas.

| Componente | Qué hace (igual que en Metrica) | Conectado en Tobby |
|---|---|---|
| `app-notifications-center` | Nuevas apiladas abajo a la derecha hasta vencer (info 5 s, aviso 10 s, error queda); panel con historial, quitar una o todas; botones de acción con confirmación (se desactivan y pueden cambiar el texto) | Fin y error de cada exportación (con «Abrir carpeta»), fin y error de conversión, avisos del organizador que antes se perdían |
| `app-blocking-popup` | Pila de ventanas; confirmaciones con botones, ventanas personalizadas (icono, título subrayado), progreso que se cierra solo al terminar (o rueda si no hay porcentaje) y renombrar. Escape y la X solo si se puede cerrar; Enter elige el botón principal; foco atrapado; los atajos de la app se pausan mientras está abierta | Reparar y restaurar proyecto (confirmación + progreso); eliminar y renombrar dibujos |
| `app-context-menu` | Submenús (con ratón o flechas), separadores, marcas, opciones que no cierran el menú (alternan o son excluyentes), atajo configurado o fijo, iconos, colores, deshabilitados; no tapa la barra de estado; Escape, clic afuera o perder el foco lo cierran | Clic derecho en la lista de dibujos: ir, renombrar, visible, bloqueado, orden, duplicar, copiar, eliminar |
| `app-status-bar` | Mensaje de quien tiene el ratón encima (solo lo borra quien lo puso), versión, estado de «Compartir en vivo» y botón del centro de notificaciones con la cantidad | La lista de dibujos deja nombre, tipo e intervalo al pasar el ratón |

Otros cambios hechos al conectarlos:

- **Idioma por defecto: español.** Venía en inglés (heredado de Metrica), por eso los avisos salían en inglés. Las preferencias guardadas con inglés por defecto pasan a español una sola vez; quien elija un idioma (campo `languageChosen`) se respeta. El inglés se carga siempre como respaldo de claves que falten (antes, en español, una clave faltante mostraba la clave).
- Textos de las ventanas en `es.json`/`en.json`; «workspace» → «proyecto» en los avisos.
- Letra de la app en `styles.css` (las capas viven fuera de `<main>`).
- Las cuatro capas se cargan con `@defer (on idle)` y el servicio de ventanas se carga al usarlo. Aun así el paquete inicial pasó de 492,6 a **507,9 kB** (aviso de presupuesto de 500 kB): son piezas de Angular y RxJS compartidas que ahora usan también los componentes diferidos.

Comprobado en la app real (desarrollo): reparar (ventana en español, Enter = Reparar, atajos pausados y reanudados), restaurar (cancelar no toca nada; confirmar restaura 2 dibujos y 2 secuencias), clic derecho en un dibujo (opciones, submenú a la izquierda si no entra, renombrar con la ventana, eliminar pide confirmación), notificación con botón y panel desde la barra. Pruebas: 33 archivos y 468 pruebas de Angular aprobadas.

Pendiente: selector de idioma (`language`, `language-mini`). Casi toda la interfaz está escrita en español directamente, sin claves de traducción; un selector hoy solo cambiaría los avisos y las ventanas. Primero hay que pasar los textos a `es.json`/`en.json`.

### Tabla general (`core/components/table`), con la lógica de Metrica

| Pieza | Qué hace |
|---|---|
| `TableState` (`services/table-state.ts`) | Orden por columna (natural para textos: «Clip 2» antes que «Clip 11»; ascendente → descendente → orden por defecto; u orden externo), selección con clic, Ctrl y Mayús (salta filas desactivadas), teclado (flechas, Ctrl+flechas mueve el foco, Mayús+flechas extiende, Espacio alterna, Enter abre, Ctrl+A), árbol plegable (flecha derecha/izquierda abre, cierra o sube al padre), arrastrar filas (arriba/abajo/dentro de carpetas, se abren solas al esperar) y archivos, columnas que se ensanchan y reordenan, y limpieza de la selección cuando cambian los datos |
| `app-table` | Desplazamiento virtual (solo dibuja las filas a la vista), encabezado fijo con flechas de orden, celdas por tipo (entero, número, texto, traducción, árbol, color, fecha, tiempo, progreso, casillas, ojo, silencio, candado) o plantillas propias (`appCellDef`), filas con error, aviso, activas o desactivadas, atajos configurables activos solo con el foco en la tabla, y las mismas salidas que la de Metrica |
| `app-inline-text-edit` | Edición en el lugar: clic sobre la fila ya elegida (sin doble clic), Enter o salir guarda, Escape cancela |
| `Paginator` | Paginador con señales: la página se ajusta si la lista se achica |

Diferencias con Metrica: sin `@angular/cdk` (el desplazamiento virtual y el reordenar columnas se hicieron a mano); la primera flecha sin fila elegida va a la primera fila (en Metrica iba a la segunda).

Primer uso: **lista de eventos** (`features/coding-events`), en lugar de la tabla escrita a mano: código, inicio, fin, duración, etiquetas y notas (editables en el lugar); doble clic o Enter lleva el video al evento; clic derecho: ir, editar notas, crear recortes de los elegidos, eliminar (con confirmación y un paso de deshacer); la barra de estado describe el evento bajo el ratón. Se agregaron `CodingService.removeEvents` y `setEventNotes`.

Comprobado en la app real con 60 eventos importados de CSV: se dibujan 22 filas (desplazamiento virtual), orden por código en los tres estados, Mayús+clic elige 4, flecha abajo con el atajo, doble clic lleva el video a 6,7 s, eliminar 3 → 57 y deshacer → 60, notas editadas en el lugar. Pruebas: 34 archivos y 477 pruebas de Angular aprobadas. La tabla se carga aparte (41,6 kB); el paquete inicial quedó en 510,9 kB.

Pendiente de la tabla: paginar u ordenar en SQLite desde Rust solo hará falta si las listas no entran en memoria (hoy los eventos ya están cargados).

### Línea de tiempo gráfica

- `core/components/timeline` dibuja una regla, un cabezal sincronizado y carriles de eventos y dibujos. Permite buscar un momento con clic o arrastre sobre la regla, acercar/alejar, desplazarse horizontalmente, seleccionar dibujos, mover barras y recortar sus extremos. Los extremos también se ajustan con las flechas del teclado. Los carriles se virtualizan para no montar miles de elementos del DOM.
- `features/timeline` conecta el componente a la secuencia y al reproductor abiertos. `CodingService.setEventInterval` y `AnnotationEditorService.updateInterval` guardan cada arrastre terminado como un paso de deshacer; la previsualización durante el movimiento no escribe en SQLite. Los dibujos bloqueados o no editables no se pueden mover.
- El panel está en la disposición inicial junto al reproductor y se agrega también a disposiciones guardadas anteriormente.
- El video muestra miniaturas del tramo visible y la forma de onda compacta del audio. Rust reduce el audio a mono/200 Hz fuera del hilo de la interfaz y devuelve hasta 4096 picos. Las miniaturas se piden en grupos de hasta dos procesos, con caché limitada. Si cambia la fuente se ignoran respuestas antiguas. En la cámara, un carril muestra la duración de la grabación y al terminar se importa el archivo como secuencia de codificación.
- Verificación: build Angular aprobado; 37 archivos y 486 pruebas de Angular aprobadas; 38 pruebas de Rust aprobadas. El test de keyframes se estabilizó con render inmediato de GSAP. En Tauri se importó un MP4 de 12 s con audio y se observaron las miniaturas; se creó un rectángulo, se movió su intervalo de 0–5 s a 2–7 s y se extendió hasta 8,944 s. La lista y SQLite reflejaron esos valores. El zoom pasó de 24 a 36 px/s y un clic en la regla movió el reproductor a 10,01 s.

Límite de la prueba manual: el archivo era un video sintético con audio, no un partido real; la captura con una cámara física no se probó. El análisis en vivo de la cámara dentro del reproductor depende del futuro `capture-canvas`.

Comparación posterior con `metrica-nexus-research/reconstructed/src/app`: Metrica separa el componente base (`core/components/timeline`) de carriles de medios, árbol de anotaciones y pausas (`features/playback/annotation-timeline`) y adaptadores de codificación/captura (`features/playback/coding-timeline`, `features/flexible-layout/components`). Tobby conserva una implementación propia: pestañas para mostrar todo, codificación o dibujos, encabezados por grupo y límites ajustables del tramo de reproducción conectados al reproductor. No se han copiado sus librerías `@metrica-sports/vis-timeline` ni `@metrica-sports/ngx-scrollbar`.

Pendiente de paridad funcional: líneas de tiempo independientes de Live y cola de exportación, carriles de estado de chroma y de tracking, y jerarquías de anotaciones con pausas. El tracking se deja para su fase posterior. Esta comparación se basa en el código reconstruido y una captura de Metrica; la interacción de esas secciones aún requiere prueba directa por el usuario.

Verificación de esta ampliación: 37 archivos y 488 pruebas de Angular aprobadas en la suite completa; luego, 7 de 7 pruebas específicas de la línea de tiempo, incluido el límite del video. La compilación final aprobó con el aviso ya conocido de tamaño inicial (512,05 kB frente al umbral de 500 kB). Falta la prueba manual de los nuevos carriles y límites en Tobby.

### Propiedades por tipo de dibujo

El panel `Propiedades del dibujo` ya está en la disposición inicial. Se amplió con controles específicos de cada tipo creado en Tobby: tamaño y relleno de círculos y formas, trazo de líneas/polígonos/mano alzada, tipografía básica, tamaño de imágenes, radio y estructura de marcadores, geometría 3D, aumento y borde de lupa, y parámetros del arrastrador. También se añadió giro y visibilidad. Cada control valida su rango, previsualiza sin guardar y registra un solo cambio al terminar; Escape cancela. La lupa se puede redimensionar desde cuatro esquinas del lienzo. Al terminar cualquier dibujo, la herramienta vuelve a selección para evitar duplicados accidentales.

La organización se inspira en los layouts por tipo de `features/options/models` de Metrica, pero los campos y el flujo son propios de Tobby. Quedan para una ampliación posterior los editores completos de transiciones, tracking y propiedades de grupos con intervalos sincronizados; el tracking sigue aplazado. El panel y el cambio de tamaño requieren prueba manual con un video real. Verificación de código: 37 archivos y 495 pruebas de Angular aprobadas; prueba específica del inspector: 32 de 32; build aprobado con el aviso de tamaño inicial ya conocido.

### Organizador igual que Metrica (15 de noviembre)

El panel `features/organizer/organizer-panel.component.ts` ya existía (hecho el 12 de noviembre) y cubría árbol, carpetas, columnas, edición en la fila, color, ojo, menús, atajos, arrastre, convertir, recortar, enlazar y mostrar en carpeta. Se completó lo que faltaba frente a Metrica:

| Qué | Cómo quedó |
|---|---|
| Zoom de la tabla | Deslizador como en Metrica (1 a 3); fila y letra crecen con la misma fórmula; se guarda en preferencias 300 ms después de soltar |
| Reproducir en pantalla completa | Botón en la barra, entrada del menú y atajos (pantalla completa y presentación): abre la secuencia y entra en presentación (`ShowcaseService.requestStart`) |
| Exportar como vídeo | Deja elegidas en Exportar las secuencias con video (también las de dentro de carpetas) y muestra el panel (`ExportVideoService.requestedTimelineIds`) |
| Nueva secuencia de codificación | Como en Metrica: pide el video y nace violeta (`#A000C7`) |
| Filas a la vista | Se avisan al servicio para «anterior/siguiente»; las secuencias en captura quedan desactivadas |
| Menús | Muestran los atajos configurados (no texto fijo) |
| Columnas | Duración en H:MM:SS, FPS con decimal, ojo en el encabezado |
| Soltar videos desde Windows | Sobre una carpeta, van dentro; sobre una secuencia, junto a ella; en otro lugar, a la carpeta abierta |

Correcciones encontradas al hacerlo:
- El chroma key se guardaba directo en la base y el organizador quedaba con su copia vieja de la secuencia; ahora pasa por el organizador.
- Una secuencia de codificación sin video ya no se marca con error.
- El ejecutable de desarrollo (`target/debug/app.exe`) estaba compilado con la interfaz incrustada vieja; se recompiló apuntando al servidor de desarrollo.

Comprobado en la app real: carpeta nueva y renombrar, mover una secuencia adentro, entrar con doble clic (`/Jugadas`) y subir, zoom (letra 14 → 16,8 px), menú con atajos, Exportar con la secuencia elegida, pantalla completa (entra y sale), carpeta destino al soltar con escalado de pantalla al 150 %. Pruebas: 40 archivos y 604 pruebas de Angular aprobadas.

Lo de Metrica que sigue sin hacerse en el organizador:
- Importar imagen, nueva diapositiva y tablero táctico: deshabilitados porque el reproductor todavía no dibuja esos tipos.
- Exportar como contenedor e importar listas `.pl3container`: son formatos de Metrica.
- Compartir a Nexus Mobile y reproducir en segunda pantalla: no existen todavía en Tobby.
- El color se elige con el selector de Windows, sin transparencia (Metrica tiene su propio selector).

## Clips como en Metrica (2026-11-15)

Probado en la app real con el vídeo de «Prueba Beta» (copia del proyecto):

- **R** graba: reproduce, franja y aguja rojas en la línea de tiempo; otra tecla, clic, rueda o pausa lo cierra → «Recording N» (20,0–22,8 s).
- **S** guarda al instante antes/después del momento actual → «VideoCut N» (50–70 s con 10 s/10 s; 297–304 s con 3 s/4 s).
- **S** con la aguja sobre un evento de codificación guarda ese evento («Tiro - 2»).
- **Ctrl+Alt+Mayús+S** abre «Ajustes de guardar clip» y guarda los segundos.
- **Mayús+C** guarda los eventos elegidos como «<código> - <n>» con etiquetas; **Alt+Mayús+C** va a la última carpeta; **Ctrl+Mayús+C** crea la lista.
- Los eventos se eligen en la línea de tiempo (Mayús+clic suma) y en la tabla; es la misma selección.
- Menú ≡ del vídeo con las opciones de la referencia.

Pendiente: «Ajustes de Descripción del Clip…», renderizado directo en GPU y lo que depende del tracking.

## Línea de tiempo de codificación como Metrica (2026-11-15)

Probado en la app real con ratón y teclado reales (secuencia «PSG v BARCELONA»):

- Una **fila por código** (nombre a la izquierda, también los códigos sin eventos); los eventos que se solapan bajan de fila.
- Clic derecho en el fondo: código nuevo, ordenar, ocultar códigos vacíos. Clic derecho en un código: renombrar, duplicar, eliminar, código nuevo arriba/abajo, mover al principio/final, ordenar (A-Z, Z-A, eventos, color, original).
- F2 / Ctrl+D / Supr actúan sobre los códigos elegidos; Supr, I y O sobre los eventos elegidos.
- Eventos: sincronizar con la aguja (todos o a partir de uno), alinear inicios/fines, eliminar (con confirmación desde el menú). Todo se deshace en un paso.

Pendiente de la línea de codificación: plantillas de códigos, exportar CSV/XML, exportar eventos como vídeo/contenedor, Nexus Mobile, mover un código antes/después de otro y «reasignar orden».

## Alinear, plantillas y exportar (2026-11-15)

- **Alinear / ajustar bordes como la referencia:** si el inicio llega al fin, el fin pasa un cuadro después; si el fin llega al inicio, el inicio pasa un cuadro antes (sin bajar de 0). El momento del evento solo se mueve si queda fuera del intervalo (punto medio). Antes se rechazaba el cambio.
- **Exportar XML** (ALL_INSTANCES + ROWS con color R/G/B 0–65535): cuando dos eventos del mismo código se pisan, el segundo empieza 0,1 s después del fin del anterior; sin duración, 0,5 s. Se volvió a leer con el importador de Rust: coincide.
- **Exportar CSV:** resumen como el de la referencia (por código: total y cuántos llevan cada etiqueta y grupo, más una fila de totales). No es una lista de eventos, así que no se puede importar de vuelta (igual que en Metrica).
- **Plantilla de códigos (`.coding`):** códigos, grupos, etiquetas, paneles y vínculos, sin eventos. Al cargarla no repite lo que ya existe con el mismo nombre; todo en un paso de deshacer. No lleva imágenes del panel ni importa los `.codepad` de Play 2.
- Comandos nuevos de Rust: `write_text_file` (escribe y renombra, sin dejar archivos a medias) y `read_text_file` (quita BOM, tope 64 MB).
- Los diálogos de guardar/abrir son los nativos de Windows y no se pueden manejar desde las pruebas automáticas: la exportación y la plantilla se probaron llamando al servicio con Rust real; los menús que abren los diálogos se comprobaron a ojo.

## Secuencia de codificación más cerca de Metrica (2026-11-15)

Comparada con `features/playback/coding-timeline` reconstruido:

- **Columna fija de códigos** (200 px) con número original, nombre y cantidad de eventos; el tiempo empieza a su derecha y ya no la tapan los eventos. Clic en su vacío deselecciona los códigos.
- **Una fila por código**: los eventos que se solapan se pisan en la misma fila (antes bajaban). Cada evento muestra su número dentro del código, con texto claro u oscuro según su color.
- **Barra de estado** al pasar el ratón: «#n Código» sobre un código y «#n Código: orden › etiquetas» sobre un evento.
- **Ctrl+clic** en un código elige sus eventos (Ctrl+Mayús+clic los suma o quita).
- **Menús**: en el código, «Mover antes de / después de», «Reasignar orden», «Seleccionar» (todo, a la izquierda o a la derecha de la aguja, por código). En el hueco de una fila, «Añadir evento en la aguja», que dura al menos un cuadro. En el evento: exportar XML/CSV y «Seleccionar». Ajustar a la aguja actúa sobre todos los elegidos. Alinear toma como referencia el evento clicado.
- **Atajos por defecto de Metrica**: Mayús+I/O ajustan, Ctrl+Mayús+I/O alinean, Ctrl+R renombra (F2 sigue valiendo), C crea un código («Código nuevo N»), Ctrl+Alt+T oculta los vacíos (se recuerda), ↑/↓ cambian el orden de los dibujos. En la pestaña de codificación los atajos actúan solo sobre eventos y códigos; Ctrl+A elige todos los eventos.
- **Zoom**: + / − en pasos del 10 %, anclados al ratón o, si no, a la aguja. Mayús+0 muestra todo el video; Mayús+1 ajusta al tramo con 1 s de margen. Se puede acercar hasta 10 cuadros. Ctrl+ sigue valiendo.
- **Números de código**: crear o duplicar un código le da el siguiente número libre. Antes una copia repetía el #1.

Comprobado en la app con una copia de «Prueba Beta»: columna, reasignar (#1/#1 → #1/#2), Ctrl+clic, barra de estado, añadir evento, Mayús+O, Ctrl+Mayús+I/O, Mayús+I y deshacer de cada uno, Ctrl+Alt+T, zoom y «Código nuevo 3». Pruebas: 43 archivos y 637 pruebas de Angular aprobadas; build aprobado con el aviso de tamaño inicial ya conocido (533,5 kB; antes 533,1 kB).

### Segunda tanda (2026-11-15)

- **Barra de botones** sobre la columna de códigos: pad de codificación (muestra u oculta el panel «coding»), filtro (enciende o apaga), códigos vacíos y «+» (código nuevo o cargar plantilla).
- **Filtrar** (en los menús de código, fila y evento): por código, por etiqueta (agrupadas) y por importación. Marcar algo enciende el filtro, como en Metrica. Los eventos que no pasan se ven apagados; con un filtro por código solo se ven esas filas, y «Ocultar vacíos» oculta también las filas sin eventos que pasen. Ctrl+A y «Seleccionar» solo eligen los que pasan. El filtro se guarda por secuencia mientras la app está abierta.
- **Fusionar**: eventos superpuestos (dentro de cada código, en un paso de deshacer). También «Crear a partir de códigos / eventos elegidos», con los cuatro modos y las condiciones de parada (evento ajeno y brecha máxima, que se recuerdan). El código nuevo queda debajo del último de origen, con los grupos de etiquetas de todos y el siguiente número libre.
- **Arrastrar**: un evento (o varios del mismo código) a la fila de otro código cambia su código, en un paso de deshacer. Durante el arrastre la barra ya se ve en la fila nueva. Arrastrar el nombre de un código lo cambia de lugar, con una línea que marca dónde quedará; si estaba elegido, se mueven todos los elegidos.
- **Estados vacíos**: «No hay una secuencia de codificación abierta» con «Nueva secuencia de codificación…»; «La secuencia no tiene códigos» con «+ Código nuevo»; y «+ Añadir video a la secuencia» en la fila del video cuando falta.
- **La vista se desplaza** hasta el código nuevo o el evento añadido.
- La aguja ya no se dibuja encima de la columna al desplazarse.

Comprobado en la app con la copia de «Prueba Beta»: filtro por código (fila oculta y botón encendido), botón de filtro, Ctrl+A con «Fusionar → Crear a partir de eventos elegidos», arrastrar el evento de «Gol» a «Gol copia» (y deshacer), arrastrar «Gol» arriba y el botón del pad. Pruebas: 43 archivos y 645 pruebas aprobadas; build aprobado (paquete inicial 535,7 kB, antes 533,5 kB).

### Tercera tanda (2026-11-15)

- **Evento en reproducción**: doble clic o Ctrl+clic en un evento lo marca con borde celeste (el elegido pasa a borde blanco, como en Metrica) y lleva la aguja a su inicio. Si deja de estar elegido, pierde la marca.
- **Anterior / siguiente elemento** (atajos del reproductor, que antes no hacían nada): en codificación recorren los eventos con las reglas de la referencia. Si el evento en reproducción está entre varios elegidos, se recorren los elegidos dando la vuelta; si no, se toma el siguiente o anterior evento por su inicio desde la aguja. Se respeta el filtro, el evento queda elegido y en reproducción, y la vista lo muestra.
- **Pausar al final del evento**: si la preferencia `autoPauseAtEventEnd` está guardada, la reproducción se detiene al final del evento. En Metrica escritorio no tiene un botón (solo en la app móvil), así que aquí tampoco.
- **Exportar como vídeo** (menú del evento): los eventos elegidos van al panel Exportar como tramos de la secuencia, sin crear clips en el organizador. Se pueden quitar uno por uno o todos. El nombre del archivo único se propone con el código, y los dibujos son los de la secuencia de origen (`ExportItem.sourceTimelineId`).

Comprobado en la app: doble clic (aguja a 0:06 y borde celeste), siguiente → 0:20 → 0:26, anterior → 0:20, clic en otro evento quita la marca, y «Exportar como vídeo» con los dos eventos de «Gol copia» (2 secuencias · 0:05 · 1 archivo). No se llegó a escribir un archivo de video. Pruebas: 43 archivos y 648 pruebas aprobadas; build aprobado (paquete inicial 537,1 kB).

### Cuarta tanda (2026-11-16): grabar/editar, contenedor y celular

- **Nombre al fusionar**: si un nombre es todo palabras en común («Gol» con «Gol copia»), ya no se abrevia y queda «Gol copia + Gol». Antes salía «Gol: C + ». Metrica tiene el mismo defecto; aquí se corrigió.
- **Grabar / Editar**: dos botones al principio de la columna de códigos, como `app-record-edit-buttons` de Metrica. El modo es el mismo del pad (`CodingPadService.editing`, antes era local del pad), así que cambiarlo en un lado lo cambia en el otro. Grabando, cada código muestra su atajo junto al nombre, y «C» no crea un código si «C» es el atajo de alguno. El valor por defecto sigue siendo «grabar», como el pad de Tobby; en Metrica era «editar».
- **Exportar como contenedor** (menú del evento): arma un `.pl3container` igual al de Metrica.
  - Es un TAR sin comprimir con un `container.json` y un video recortado por evento, en la raíz.
  - `container.json` lleva `version`, `elements`, `videos`, `datas`, `images` y `xmls`. `userId` y `userEmail` van vacíos (Metrica guarda ahí el usuario).
  - Cada elemento es la secuencia del tramo (`start`/`end` exactos, sin márgenes) con el dibujo del video base. `fromTime`/`fromFrame` siguen la convención de Metrica (tiempo del archivo = tiempo de la secuencia − `fromTime`), al revés que el recorte interno de Tobby.
  - El TAR lo escribe Rust (`services/container.rs`, `write_container_file`) a un temporal que luego se renombra, y borra los recortes. Se probó con `tar` de Windows.
  - Tracking y calibración no viajan (Tobby todavía no los recorta).
- **Compartir al móvil** (menú del evento), para las apps propias de iOS y Android.
  - Exporta cada evento a MP4 como Metrica (video y dibujos, H.264, sin audio) y, cuando termina, se lo ofrece a los celulares emparejados de la sala local.
  - Solo se habilita con al menos un celular emparejado. El panel de la sala muestra cuántos hay.
  - Protocolo en `services/communication.rs`: `shared-clips` con la lista de clips (la sala completa `size`). El celular pide `get-file` con `fileId` y `offset` y recibe `file-start`, los bytes en mensajes binarios de 256 kB y `file-end`, o `file-error`.
  - Se puede retomar desde cualquier byte, como recomienda el estudio de Nexus Mobile.

Pruebas: 46 archivos y 659 pruebas de Angular, y 48 de Rust, aprobadas (incluye un celular de prueba que baja un archivo de 600 kB desde el byte 100 000). El build pasa, pero los estilos de la línea de tiempo quedaron en 7,99 kB, justo debajo del límite de error de 8 kB.

Probado en la app (Tobby recompilado, copia de «Prueba Beta», 2026-11-16):
- **Contenedor**: los dos eventos de «Gol copia» se exportaron en 14 s. `tar` lo lee; `container.json` trae las dos secuencias (20–22 s y 26–29 s, `fromTime` 20000 y 26000), y según ffprobe los videos duran 2,0 s y 3,0 s. Esa secuencia no tiene dibujo de video base, así que `annotations` va vacío.
- **Compartir**: un celular simulado (cliente WebSocket en Node) se emparejó con el código, y «Compartir al móvil» pasó a estar habilitado. Tardó 61 s en preparar los dos clips (con dibujos, 1280 × 720). El celular recibió la lista con los tamaños, bajó los dos MP4 completos (H.264, sin audio, 2,0 s y 3,0 s) y retomó el primero desde la mitad con los mismos bytes.
- No se probó con un celular real (todavía no existe la app).

Sigue pendiente: la app de celular que use este protocolo; importar `.pl3container` en Tobby; «Ajustes de compartir clips» (hoy son fijos); y que el contenedor lleve también tracking y calibración cuando Tobby los tenga.

### Quinta tanda (2026-11-16): carpeta a elegir, importar XML, ajustes de compartir y atajos

- **Guardar clip en carpeta ▸** y **Crear lista de reproducción en carpeta ▸** (menú del evento y de la tabla de eventos): árbol de carpetas del proyecto como el de la referencia (raíz primero; una carpeta con subcarpetas se despliega y su primera opción es «Usar esta carpeta»).
- **Importar XML…** en el menú del código y del fondo de la secuencia; si hay eventos repetidos pregunta antes de importarlos.
- **Mostrar ajustes de compartir clips…**: qué se comparte (vídeo con dibujos o solo vídeo), calidad y audio. Se guardan y los usa «Compartir al móvil». La referencia ofrece todos los ajustes de exportación; aquí solo esos tres.
- **Atajos**: Ctrl+M exporta como vídeo, Ctrl+Alt+M como contenedor, y eliminar pasa a mostrarse como Ctrl+Supr (Supr y Retroceso siguen valiendo).

Probado en la app con clics y teclas reales sobre una copia de «Prueba Beta»: guardar «Gol - 1» en la carpeta «Messi», crear la lista «Gol» en la raíz, cambiar la calidad de compartir a baja, Ctrl+Supr (3 → 2 eventos, y deshacer) y Ctrl+M (el evento aparece en el panel Exportar). «Importar XML…» no se pulsó en la app (abre el diálogo nativo). Pruebas: 47 archivos y 663 pruebas aprobadas; build aprobado.

### Sexta tanda (2026-11-16): ≡ de pestañas, grupo parental y actualizar preset

- **≡ de la pestaña de codificación y de medios**: Grabar Clip (R), Guardar Clip (S), sus variantes en carpeta y Ajustes de Guardar Clip. En medios, además Añadir Pausa (P). Todas con «Cerrar» (contrae la línea de tiempo).
- **Agrupar ▸ Parental ('nombre')**: el dibujo clicado es el padre; los demás elegidos pasan a ser sus hijos y toman su intervalo. Si el padre estaba bajo uno de los elegidos, sale de esa cadena (sin ciclos). Un solo paso de deshacer. «Estándar (sin padre)» es el agrupar de siempre.
- **Actualizar preset**: solo con un dibujo elegido, sin padre, que vino de un preset guardado. Reemplaza su contenido (con sus hijos) y conserva id, nombre, grupo y fecha. Los presets de fábrica no se actualizan. «Actualizar preset por defecto» de Metrica es solo para desarrollo (no aparece en la versión de producción), así que no se hizo.

Pruebas: 47 archivos y 665 pruebas de Angular aprobadas (incluye el grupo parental y actualizar preset). Build aprobado tras recortar el CSS del componente de línea de tiempo al límite de 8 kB.
Probado en la app: los dos ≡ muestran las opciones nuevas. El grupo parental y actualizar preset no se probaron con clics en la app.

### Séptima tanda (2026-11-16): modo por defecto, línea de Live

- **Modo por defecto del pad y de la línea de codificación: Editar** (como Metrica). Antes arrancaba en Grabar. Las pruebas del pad que dependen de grabar lo fijan explícitamente.
- **Línea de captura (Live)**: en el ≡ de la línea de captura, «Seguir Borde en Vivo (zoom al grabar)» (con casilla) y «Ajustes de Live…», que lleva el foco al selector de cámara. Seguir borde apaga el seguimiento automático de la aguja. La preferencia no se guarda entre sesiones.
- **Sin hacer**: el popup de Ajustes de Live de Metrica (fuentes URL, servidor de captura, conexión a servidor). Tobby solo tiene selección de cámara local.
- **App de celular (Nexus Mobile)**: no existe en Tobby. El código de Android extraído en `extraction/nexus-mobile-android` es de Metrica; hacer una app de celular para Tobby es un proyecto aparte.
