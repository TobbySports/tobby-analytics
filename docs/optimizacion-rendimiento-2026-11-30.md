# Optimización de rendimiento — análisis exhaustivo (2026-11-30)

Módulos: tracking de jugadores, calibración del césped, reproductor de video, importación y exportación.
Objetivo del producto: fluidez en un PC de 4 GB.

Cómo se hizo: una primera pasada propia y luego cinco agentes (uno por módulo) leyendo todo el código. Los puntos clave de cada agente se **verificaron a mano en el código** antes de entrar aquí.

Etiquetas:
- **[medido]** = número tomado en la app real (release, Pyroscope, muestreador por proceso, trazas de Chromium).
- **[verificado]** = comprobado leyendo el código.
- **[est.]** = estimación; hay que medirla después de cada cambio.

Rutas abreviadas: `R/` = `desktop/src-tauri/src/services/`, `TE/` = `crates/tracking-engine/src/`, `F/` = `frontend/src/app/core/services/`.

---

## 1. Plan de trabajo priorizado

### Fase 1 — cambios chicos, bajo riesgo, efecto inmediato

| # | Cambio | Módulo | Ganancia | Datos |
|---|---|---|---|---|
| 1 | No redibujar en pausa: animaciones y cámara calibrada marcan cambio solo si algo cambió | Reproductor | ~30 % de núcleo + ~25 % GPU en reposo → ~0 | [medido] |
| 2 | Pasar a `async` los comandos de base de datos y archivos (`workspace_db_*`, `read_text_file`, etc.) | Importación / todo | Sin congelamientos de la ventana al abrir o guardar | [verificado] |
| 3 | SQLite: `journal_mode=WAL`, `synchronous=NORMAL` | Importación / todo | 3-10× menos latencia por guardado | [verificado: 0 PRAGMAs] [est.] |
| 4 | Cola de miniaturas (2 a la vez, solo las visibles) | Importación | Evita decenas de FFmpeg simultáneos (GB de RAM) | [verificado] |
| 5 | Guardar la validación GPU/CPU y mantener viva la sesión del detector | Jugadores | Clic de seguimiento ~2 s → <0,5 s | [verificado] [est.] |
| 6 | Calibración: hash de modelos en caché + W18 perezoso | Césped | 3-5 s de los 6 s de arranque | [medido 6 s] [est.] |
| 7 | Pausar el reproductor principal durante el export | Export | 16 % del hilo principal en el export | [medido] |
| 8 | `[profile.release]` con `lto = "thin"` y `codegen-units = 1` | Rust | Bucles numéricos algo más rápidos | [verificado: no existe] [est.] |
| 9 | Corregir el bug de `fill_backward` (cortar la cadena en cuadros candidatos o rechazados) | Césped | Homografías correctas | [verificado] |

### Fase 2 — cambios medianos, mucho impacto

| # | Cambio | Módulo | Ganancia |
|---|---|---|---|
| 10 | Corrección manual o "Mejorar con W18": recalcular solo el tramo entre anclas, no todo el clip | Césped | De minutos u horas a <1 s por clic [verificado el relanzamiento] [est.] |
| 11 | Decodificar ya achicado en FFmpeg (`spawn_scaled`): calibración a 640×360, tracking a 540p, export al tamaño de salida | Césped, jugadores, export | 4-9× menos bytes y trabajo por píxel [est.] |
| 12 | RANSAC de la homografía con corte adaptativo | Césped | ~10× en esa etapa [verificado] [est.] |
| 13 | Caché parcial de la calibración incremental (no reescribir todo cada 50 cuadros) | Césped | De O(n²) a O(n) en disco [verificado] |
| 14 | Reintentos escalonados en planos sin cancha | Césped | 30-60 % menos en partidos reales [est.] |
| 15 | Conversión al importar: remux cuando alcance; codificador por hardware si hay que recodificar | Importación | Remux 20-100×; hardware 3-8× [est.] |
| 16 | Una sola llamada a ffprobe por archivo, en paralelo con límite, y precalentar ffprobe al abrir la app | Importación | 2-6 procesos menos por archivo [verificado] |
| 17 | Export: cuadros repetidos en pausas sin volver a pedirlos ni subirlos | Export | Proporcional al tiempo en pausa [est.] |
| 18 | Angular: bucle fuera de la zona, aguja movida en el DOM, `OnPush` | Reproductor | 12-15 puntos del 16-18 % por cuadro [verificado: 0 OnPush] [est.] |
| 19 | Liberar los atributos de geometría al reconstruir líneas (fuga de VRAM) | Reproductor | Memoria de GPU estable en sesiones largas [verificado] |
| 20 | Liberar etiquetas de jugadores que no se usan y no guardar el archivo entero en el deshacer | Jugadores (UI) | Memoria estable [verificado] |

### Fase 3 — cambios grandes (planificar y medir)

| # | Cambio | Módulo | Motivo |
|---|---|---|---|
| 21 | Formatos binarios o columnares para calibración y tracking (y subir el tope de 64 MB) | Césped, jugadores | Un partido completo **no se puede cargar** hoy [verificado tope 64 MB] [est. tamaños] |
| 22 | Tracking en streaming y observaciones sin firma completa | Jugadores | ~1,2 GB → ~150 MB en partidos de 90 min [est.] |
| 23 | Detector con batch dinámico (mosaico en una sola pasada) | Jugadores | 20-40 % del detector [est.] |
| 24 | Entrada del export en YUV y textura convertida en shader | Export | 2,7× menos bytes de entrada [est.] |
| 25 | Post-proceso del tracking con índices (link_fragments, assign_roles, bridge_occlusions, k_medoids) | Jugadores | Evita O(n²)–O(n³) en partidos largos [est.] |
| 26 | Importar contenedores sin pasar por `%TEMP%` y solo lo necesario | Importación | Mitad o un tercio de E/S [verificado] |
| 27 | FFmpeg reducido (solo lo que usa la app) | Todo | Binarios de 228 MB → 20-60 MB; arranque en frío de 14 s [medido el 11-nov] |
| 28 | Export "rápido sin recodificar" (`-c copy`) como opción explícita | Export | De minutos a segundos cuando se puede [est.] |

---

## 2. Línea de base medida

| Situación | Dato [medido] |
|---|---|
| App en reposo (pausa) | Renderer de WebView2 ~30 % de núcleo, GPU ~25 %; 60 cuadros/s completos (~40 llamadas de dibujo, 6 escenas) |
| RAM en reposo | ~470 MB (WebView2 ~400 MB, Rust 69 MB) |
| Export Recording 6 (720p, 1149 cuadros) | 79,6 s → **51,6 s** tras doble PBO + YUV (hecho hoy) |
| Traza del export (15 s) | Hilo principal 82 % ocupado; recibir video por WebSocket 3-5 s; esperar a la GPU 1,2 s; `_animate` 2,5 s |
| Calibración (287 cuadros) | 34 s, 6 s de arranque; Rust hasta 175 % CPU y 212 MB; FFmpeg 116 MB; pico total 751 MB |
| Tracking de clip completo (25 jugadores) | 91 s con DirectML (corrida anterior) |

---

## 3. Reproductor de video

**Cómo funciona.** `MetaPlaybackService._animate` ([F/playback/meta-playback.service.ts:301](../frontend/src/app/core/services/playback/meta-playback.service.ts)) corre a 60 Hz mientras haya una secuencia cargada. `Playback.animate()` emite `update$` siempre, también en pausa. `connectPlaybackToEngine` ([F/rendering/playback-canvas.controller.ts:56](../frontend/src/app/core/services/rendering/playback-canvas.controller.ts)) recalcula animaciones, actualiza renderers y llama a `render()`, que ya dibuja solo si algo está "sucio".

**Hallazgos**
1. **Redibujo en pausa [medido + verificado].**
   - `RendererAnimationEngine.seek` ([renderer-animation-engine.ts:245](../frontend/src/app/core/services/rendering/animations/renderer-animation-engine.ts)) marca como cambiado a cada renderer animado aunque `applyAnimationValue` no haya cambiado nada: ~1000 marcas/s.
   - `_updateFieldCalibration` (~[playback-canvas.controller.ts:890-915](../frontend/src/app/core/services/rendering/playback-canvas.controller.ts)) arma una cámara nueva (~20 objetos) en cada tick, y `setCalibratedCamera3d` ([render-engine.ts:246](../frontend/src/app/core/services/rendering/render-engine.ts)) marca cambio siempre.
   - **Arreglo:** `applyAnimationValue` devuelve si cambió; `seek` marca solo si algo cambió. Saltar `animations.seek` si el tiempo y el estado no cambiaron y no hay animaciones en vivo (`hasLiveAnimations`). Memorizar la cámara por `frame_index` + rectángulo del video + vista 2D, y reusar la instancia. Con eso, `animate()` puede dejar de emitir en pausa y el bucle puede dormir hasta `play`, `seek` o una animación en vivo.
2. **Trabajo por cuadro al reproducir [verificado parcialmente].**
   - `RenderEngine.update` llama `update` a todos los renderers, incluidos los que están fuera de su tramo.
   - `BaseLineRenderer.refreshGeometry` usa `JSON.stringify` de ~15 campos más los puntos en cada cuadro y por cada línea, para saber si cambió.
   - Formas, estelas y textos marcan cambio y actualizan materiales aunque no tengan efectos que dependan del tiempo.
   - **Arreglo:** saltar renderers fuera de ventana; un contador `_geometryVersion` en vez de `JSON.stringify`; un uniforme de tiempo global y marcar cambio solo si hay brillo o rayas. [est. 30-50 % del JS por cuadro con 10+ dibujos]
3. **Angular [verificado: ningún componente usa `OnPush`].**
   - `timeline-panel` copia `playback.time` a una señal en cada tick, y dos `effect` de la línea de tiempo corren por tick.
   - **Arreglo:** correr el bucle con `runOutsideAngular`, mover la aguja con `style.transform`, actualizar las señales de texto a ~10 Hz y poner `OnPush` en el reproductor y la línea de tiempo.
4. **Fuga de memoria de GPU [verificado].**
   - `toBufferGeometry` ([F/rendering/geometry/ribbon-geometry.ts](../frontend/src/app/core/services/rendering/geometry/ribbon-geometry.ts)) reemplaza `position`, `normal` y `uv` sin liberar los atributos anteriores. three.js no borra esos buffers hasta liberar la geometría, así que se acumulan al arrastrar puntos o animar curvas.
   - **Arreglo:** reusar atributos con capacidad creciente (`DynamicDrawUsage`, `setDrawRange`) o liberarlos antes de reemplazarlos.
5. **Orden de escenas.**
   - Mover un dibujo 2D marca el orden como cambiado, y `_order()` recrea todas las escenas.
   - **Arreglo:** marcar solo si cambió `z` y reusar escenas si la partición no cambió.
6. **Arrastrar la aguja.**
   - Cada evento del ratón hace un `seek` completo (todos los renderers) y asigna `currentTime` al `<video>` (`media-element-sync.class.ts`).
   - **Arreglo:** un solo `seek` por cuadro de animación, `fastSeek` mientras se arrastra y el valor exacto al soltar.
7. **Overlay de jugadores.**
   - `player-tracks.overlay.ts` crea unos 900 objetos chicos por cuadro y llama `computeBoundingSphere` sin necesidad.
   - Las etiquetas solo se ocultan y no se liberan hasta cerrar el lienzo [verificado].
   - **Arreglo:** recalcular solo si cambió el tiempo del video; escribir directo en el `Float32Array`; usar un pool de etiquetas.
8. **Video [verificado `preload="auto"`].**
   - **Arreglo:** usar `preload="metadata"` en equipos de 4 GB.
   - A 4x o en reversa el sincronizador encadena saltos: dejar un solo salto en vuelo.

---

## 4. Exportación

**Cómo funciona (con lo hecho hoy).**
1. Rust decodifica el original ([R/frame_source.rs:101](../desktop/src-tauri/src/services/frame_source.rs), RGBA a resolución original) y lo manda por WebSocket.
2. El frontend lo sube con `setExternalFrame` y dibuja con three.js.
3. Convierte a YUV en la GPU, lo lee con dos PBO y lo envía a FFmpeg.

**Hallazgos y arreglos**
1. **Entrada a resolución original en RGBA [medido 3-5 s/15 s].** Además se copia con `to_vec()` en Rust ([frame_source.rs:197](../desktop/src-tauri/src/services/frame_source.rs)) [verificado].
   - **(A) Barato:** `scale` al tamaño de salida en FFmpeg (2,25× menos en 1080p→720p, 9× en 4K) [est.].
   - **(B)** YUV con conversión en shader (2,7×) [est.].
2. **Pausas.** Los cuadros repetidos se piden, se envían (8 MB en 1080p), se suben y se dibujan igual.
   - **Arreglo:** si el tiempo del video no cambió, no pedir ni subir. Si tampoco cambiaron los dibujos, repetir el último cuadro (FFmpeg ya acepta un cuerpo vacío para repetir).
3. **Decodificación a demanda sin lectura adelantada.**
   - **Arreglo:** un hilo lector con un canal de 3 cuadros y buffers reutilizados.
4. **FFmpeg compite con WebView.** Hoy no usa `-hwaccel` ni limita `-threads` al decodificar.
   - **Arreglo:** `-threads 2` al decodificar, y prioridad de proceso *por debajo de lo normal* (`BELOW_NORMAL_PRIORITY_CLASS` en `ffmpeg::command`).
5. **Lectura de GPU (~7,5 s).**
   - **Corto plazo:** 3 PBO para que la copia no coincida con el cuadro siguiente.
   - **Experimento:** WebCodecs `VideoEncoder` desde el lienzo (sin lectura de GPU ni x264), detrás de un interruptor.
6. **Trabajo repetido por cada secuencia.**
   - Problema: cada secuencia crea su propio contexto WebGL, renderer y shader YUV, un `<video>` que espera hasta 15 s, `wait(600)` y un ffprobe.
   - **Arreglo:** reusar el renderer y el conversor mientras no cambie el tamaño; abrir primero la fuente de Rust; cambiar la espera fija por un sondeo con tope.
7. **`preserveDrawingBuffer: true` [verificado]:** no hace falta con la lectura por PBO, porque se lee justo después de dibujar. Quitarlo ahorra una copia del buffer.
8. **Envío a FFmpeg.**
   - **Arreglo:** ventana de 3; un hilo escritor dedicado en vez de un `spawn_blocking` por cuadro.
9. **Codificador.**
   - Problema: la prueba de codificadores por hardware (`video_encoder`) corre de forma síncrona la primera vez.
   - **Arreglo:** calentarla al arrancar la app; `-threads` según núcleos; `+faststart` opcional.
10. **Solo video.** Hoy siempre se recodifica.
    - **Arreglo:** un modo "rápido sin recodificar" (`-c copy`, demuxer concat) cuando no hay pausas y el tamaño, los fps y el códec coinciden, como opción explícita.

---

## 5. Calibración del césped

**Cómo funciona.** `field_calibration::run` ([R/tracking/field_calibration.rs:634](../desktop/src-tauri/src/services/tracking/field_calibration.rs)):
1. Abre dos modelos.
2. Decodifica a resolución completa.
3. Por cuadro, en un hilo: flujo óptico, propagación y detección (small, y W18 si falla).
4. Al final: relleno hacia atrás, reconciliación, suavizado y cámara.

**Hallazgos y arreglos**
1. **Cada corrección manual o mejora W18 recalibra todo [verificado].**
   - `F/field-tracking.service.ts` llama `start(target)` después de guardar, con `force` cuando ya hay resultado; `run` vuelve a decodificar y calcular todo.
   - **Arreglo:** guardar los movimientos de cámara (~64 B/cuadro) en un archivo binario aparte y, al corregir, rehacer solo el tramo entre el ancla anterior y la siguiente (propagación + reconciliación + suavizado local).
2. **Tope de 64 MB [verificado].**
   - `R/file_system.rs:35` (`MAX_TEXT_FILE`). El JSON de un partido de 90 min rondaría 80-100 MB [est.], y la carga pasa por String → IPC → JSON.parse (~450 MB de pico) [est.].
   - **Arreglo:** formato binario por cuadro (~125 B/cuadro, ~8 MB) leído sin `JSON.parse`, con las observaciones aparte y cargadas al editar.
3. **Planos sin cancha.**
   - Tras un fallo se intenta detectar en todos los cuadros siguientes, con dos modelos.
   - **Arreglo:** reintentos escalonados (cada 5, luego 12, máx. ~1 s; reinicio en cada corte); no lanzar W18 si el chico encontró menos de 4 puntos; prefiltro de "fracción de verde" opcional.
4. **Resolución completa [verificado].** `FrameReader::spawn` en [:721](../desktop/src-tauri/src/services/tracking/field_calibration.rs).
   - **Arreglo:** `spawn_scaled` a 640×360 con `flags=area`, escalando la homografía al tamaño original. Validar contra el resultado actual (mediana de reproyección).
   - Al reanudar, saltar con `-ss` en vez de decodificar y descartar.
5. **Caché parcial O(n²) [verificado].**
   - `persist_cache` ([:325](../desktop/src-tauri/src/services/tracking/field_calibration.rs)) clona y serializa todo cada 50 cuadros: ~1.350 reescrituras en un partido. El contador de anclas recorre todo cada 5 cuadros.
   - **Arreglo:** registro que solo agrega al final (append-only), `to_writer(BufWriter)` y un contador incremental.
6. **RANSAC de la homografía sin corte adaptativo [verificado].**
   - `TE/calibration/homography.rs:100-122` hace 2000 iteraciones y solo corta si todos los puntos son inliers.
   - **Arreglo:** N adaptativo (`ln(0,01)/ln(1−w⁴)`, tope 2000) y buffers reutilizados. En el suavizado, ajuste directo (DLT) en vez de RANSAC.
7. **Arranque [verificado].**
   - Se calcula el SHA-256 en cada `FieldDetector::new` ([TE/calibration/inference.rs:46](../crates/tracking-engine/src/calibration/inference.rs)), también en cada reintento DirectML(0) → DirectML(1) → CPU, y se abren las dos sesiones.
   - **Arreglo:** hash en caché por tamaño y fecha, W18 perezoso, sesiones vivas un rato entre corridas.
8. **Preprocesado.**
   - `preprocess_image` ([inference.rs:152](../crates/tracking-engine/src/calibration/inference.rs)) usa un bilineal en `f64` y un `Vec` nuevo en cada inferencia.
   - **Arreglo:** pesos por eje precalculados y un buffer persistente (casi desaparece con el punto 4).
9. **Bug en `fill_backward` [verificado].**
   - Al recorrer hacia atrás, un cuadro candidato o rechazado se salta sin cortar la cadena, así que el cuadro anterior se propaga desde uno dos pasos adelante con el movimiento de un solo paso.
   - **Arreglo:** `next = None` en esos cuadros.
10. **"Mejorar con W18" y corrección manual.** Abren W18 desde cero, decodifican a resolución completa y reescriben el archivo entero.
    - **Arreglo:** sesión residente, `spawn_scaled`, búsqueda binaria en `upsert_by_priority`.
11. **Frontend.**
    - `fieldCalibrationVertices` proyecta ~220 puntos con dos búsquedas binarias cada uno.
    - `unproject` invierte la matriz en cada llamada.
    - El `effect` del panel vuelve a leer y parsear el archivo entero con cada cambio de la secuencia.
    - **Arreglo:** puntos de cancha precalculados, homografía una vez por cuadro, inversa en caché y saltar la recarga si no cambiaron ni la fecha ni el tamaño.

---

## 6. Tracking de jugadores

**Cómo funciona.** `automated_tracking::run` ([R/tracking/automated_tracking.rs:177](../desktop/src-tauri/src/services/tracking/automated_tracking.rs)):
1. Decodifica a resolución completa.
2. Valida la GPU contra la CPU.
3. Por cuadro, corre en paralelo el detector (mosaico adaptativo, una pasada por recorte) y la cámara; después la apariencia.
4. Al final, el post-proceso.

**Hallazgos y arreglos**
1. **Resolución completa y en serie [verificado].**
   - **Arreglo:** `spawn_scaled` a 540p (`flags=area`), un hilo lector con un canal de 3 cuadros, `-threads 2` y baja prioridad para FFmpeg. Validar que no se pierdan jugadores lejanos (el benchmark de detectores sirve). [est. 15-35 %]
2. **Sesiones y validación por clic [verificado].**
   - `validated_detector` corre en cada clic de seguimiento (`R/tracking/player_tracking.rs:168`, `:227`) y en cada clip.
   - **Arreglo:** guardar la elección de dispositivo (`OnceLock` + archivo con modelo/GPU/driver) y mantener viva la sesión, calentándola al abrir el panel. [est. ~2 s → <0,5 s por clic]
3. **Mosaico.**
   - Hay un `session.run` por recorte, con un tensor nuevo de 2 MB, y `paint` hace un bilineal por píxel con un closure.
   - **Arreglo:** ONNX con batch dinámico (una pasada por cuadro), buffer persistente, pesos por eje y preparar el recorte k+1 mientras corre el k.
4. **Flujo óptico.**
   - **Corrección a la primera versión de este informe:** el RANSAC de `camera.rs` **sí** es adaptativo (mínimo 50 iteraciones). Solo sobra el `Vec` por iteración.
   - Lo que sí cuesta:
     - unos 20 MB de buffers nuevos por cuadro;
     - gradientes calculados dos veces por pirámide;
     - la rama `inside` de `window()` dentro del doble bucle;
     - `good_features` completo en cada cuadro (KLT puede reusar las esquinas seguidas).
   - **Arreglo:** un `Scratch` reutilizable, gradientes en caché, `window` con rama rápida, reponer esquinas cada N cuadros. [est. 30-50 % del tiempo de cámara]
5. **Memoria en partidos largos [est.].** Cada detección guarda la firma de 64 `f32`, copiada a `FrameDetection` y a cada `Observation`: ~1,2 GB en 90 min.
   - **Arreglo:** alimentar el rastreador en streaming y guardar en el tracklet una suma y un contador (lo que usa `mean_signature`).
6. **Post-proceso con partidos largos [est.].**
   - `link_fragments`: matriz n×n y Hungarian O(n³) hasta 10 rondas.
   - `assign_roles`: O(C²·n).
   - `k_medoids`: O(n³).
   - `bridge_occlusions`: recorre todos los tracks por cuadro de hueco.
   - **Arreglo:** ventanas ordenadas con `partition_point`, resolver por plano (ningún enlace cruza un corte), muestrear en k-medoids e índice por cuadro.
7. **Seguimiento interactivo.**
   - La pasada hacia atrás abre un FFmpeg por cada bloque de 25 cuadros.
   - `small_hsv` se calcula sin usarse.
   - `torso_signature` se calcula dos veces por candidato.
   - `snap` vuelve a probar el tamaño del video en cada clic.
   - **Arreglo:** guardar los cuadros de la ida en un archivo temporal, o bloques de 100 con un solo FFmpeg; cachear lo demás.
8. **Archivo de resultados.**
   - JSON con `f64` de 17 dígitos (~150 B por caja) [est.].
   - Un partido de ~23 min ya supera el tope de 64 MB [est.].
   - `to_string` arma todo en memoria.
   - **Arreglo:** formato columnar (`Int32Array` de cuadros + cajas `f32` redondeadas a 0,1 px, ~20 B por caja), `to_writer`, comandos `async`.
9. **Frontend [verificado].**
   - `_edit` serializa y reescribe el archivo entero por cada corrección, y el deshacer guarda hasta 30 copias completas.
   - `mergeSegment` copia cuadros y crece con la sesión.
   - **Arreglo:** deshacer por operaciones inversas, soltar el JSON después de indexar, un archivo por tramo.
10. **Detalles.**
    - `estimate_grass` en cada cuadro ordena ~10 k valores.
    - `std::env::var` se lee por cuadro y por recorte.
    - `params.clone()` por cuadro.
    - `accumulate(cameras)` se calcula dos veces.
    - `track_players` no informa avance ni se puede cancelar (se queda en 97 %).

---

## 7. Importación

**Procesos por operación [verificado].**
- **Video:** 2 ffprobe, más un tercero que lee el archivo entero si los fps parecen falsos (VP8).
- **Imagen:** 1 ffprobe solo para leer el tamaño.
- **Convertir:** 5-6 ffprobe + 1 ffmpeg.
- **Miniatura:** 1 ffmpeg por secuencia, sin límite de procesos simultáneos.
- Todo va en serie, salvo las miniaturas.

**Hallazgos y arreglos**
1. **Miniaturas sin límite [verificado].**
   - `F/export/timeline-thumbnail.service.ts:30-46` lanza un `media_thumbnail` por cada secuencia sin miniatura.
   - **Arreglo:** semáforo de 2 en Rust, solo las visibles, `-threads 1 -an -noaccurate_seek -skip_frame nokey`. La caché nunca se limpia.
   - El `new Map(map)` por cada miniatura es O(n²).
2. **Comandos síncronos en el hilo de la ventana [verificado].**
   - Afecta a `workspace_db_*` (`R/database/workspace_databases.rs`), `read_text_file`, `write_text_file`, `copy_file`, `move_path` y `remove_path`.
   - **Arreglo:** `async` + `spawn_blocking`; mutex por proyecto.
3. **SQLite sin ajustes [verificado].**
   - **Arreglo:** `journal_mode=WAL`, `synchronous=NORMAL`, `temp_store=MEMORY`. Hacer `wal_checkpoint(TRUNCATE)` antes de copias de respaldo; WAL no sirve en unidades de red (alternativa: `TRUNCATE` + `NORMAL`).
4. **Abrir proyecto.**
   - `get_all` convierte cada fila a `serde_json::Value` y Tauri lo vuelve a serializar. En JS hay `structuredClone` triple por actualización.
   - **Arreglo:** devolver el JSON crudo (`json_group_array`) como respuesta binaria y cargar de forma perezosa los tipos pesados.
5. **Contenedores .tbb [verificado].**
   - Se extrae todo en `%TEMP%`, incluso lo que después se descarta. `container.json` va al final del TAR.
   - **Arreglo:** primera pasada solo por cabeceras hasta `container.json`; segunda, extraer solo lo necesario directo al proyecto (`.partial` + `rename`). Buffers de 1 MB, avance y cancelación.
6. **Conversión.**
   - Siempre `libx264` ([R/video_conversion.rs:13](../desktop/src-tauri/src/services/video_conversion.rs)), con un `scale` que obliga a recodificar aunque el ancho y el alto ya sean pares.
   - **Arreglo:**
     - agregar `codec_name`, `pix_fmt`, `format_name` al probe;
     - remux (`-c copy`) si ya es H.264 yuv420p;
     - `scale` solo si el ancho o el alto son impares;
     - codificador por hardware (NVENC/QSV/AMF) probado una vez y en caché;
     - una conversión a la vez.
7. **Recorte.**
   - **Arreglo:** `-c copy` cuando no hace falta exactitud de cuadro, compensando el desfase con el primer PTS real.
8. **ffprobe.**
   - **Arreglo:**
     - precalentar al abrir la app;
     - `probe` y `verify_video_tail` en paralelo;
     - el frontend con 2-3 a la vez;
     - imágenes sin proceso (crate `imagesize`);
     - `-show_entries` mínimo;
     - conteo de paquetes con `-read_intervals "%+#500"`;
     - timeout de ~30 s.
9. **Validación duplicada.** Rust ya hace el probe del resultado; incluirlo en el evento final para que el frontend no lo repita.
10. **XML/CSV grandes.**
    - **Arreglo:** lector por eventos de `quick_xml`, tope de tamaño, duplicados con claves numéricas y guardado por lotes.
11. **Otros.**
    - `path_exists` en serie por cada extensión y por cada medio: hacer un comando por lote.
    - `write_workspace_file` escribe directo, sin temporal + `rename`: un corte durante el guardado puede corromper el proyecto.

---

## 8. Transversal

- **Gestor común de sesiones ONNX:** un `OnceLock` por modelo, abierto la primera vez y liberado tras unos minutos sin uso, para no retener memoria en 4 GB.
- **FFmpeg:**
  - prioridad por debajo de lo normal en todos los procesos;
  - `-threads` limitado;
  - versión reducida de los binarios.
  - Medir el arranque en frío y en caliente antes y después.
- **Pruebas:** con menos de 1 GB libre, las pruebas del frontend se colgaron. Correrlas con la app y Docker cerrados, o limitar los workers de vitest.
- **Verificación de cada fase:** repetir las mediciones de la sección 2 con `tools/pyroscope` (workload.py, sampler.py) y Pyroscope (fase etiquetada).

---

## 9. Cambios ya hechos (sin commit)

| Cambio | Archivos | Estado |
|---|---|---|
| `followNeedle` sin leer el DOM | `timeline.component.ts`, `timeline.spec.ts` | Pruebas OK |
| Lectura de GPU con doble PBO | `export-frame-renderer.ts` | Pruebas OK, medido en la app |
| Export en YUV 4:2:0 BT.709 | `yuv-frame-converter.ts` (+spec), `export-frame-renderer.ts`, `export-video.service.ts`, `export.rs` | Shader verificado byte a byte; export 79,6 → 51,6 s |
| Forma 3D del catálogo sobre el césped | `render-engine.ts` (`groundPointAtCanvas`), `playback-canvas.controller.ts`, `rendering-infra.spec.ts` | Tipos OK; **falta** correr las pruebas y probar en la app |

Pendientes:
- Probar la Forma 3D en la app.
- Mover una Forma 3D con el ratón todavía suma desplazamientos de pantalla.
- Borrar la Forma 3D invisible y el Rectángulo 2D de prueba en "Prueba Beta".
