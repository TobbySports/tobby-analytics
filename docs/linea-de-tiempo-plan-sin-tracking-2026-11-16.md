# Línea de tiempo: plan de cierre sin tracking · 16 de noviembre de 2026

Este documento reemplaza, para la línea de tiempo, los inventarios antiguos que todavía hablan de miniaturas, forma de onda o de una línea de codificación inexistente. El código actual ya tiene una línea de tiempo gráfica completa para medios y codificación, además de una versión básica para captura.

## Alcance excluido

Se deja para la fase final todo lo que necesite tracking o calibración:

- tracking de campo, jugadores y clip completo;
- rangos de tracking o calibración sobre el medio;
- homografía, Surface y perspectiva dependiente de la cancha;
- estados de disponibilidad de ATD y seguimiento de jugadores.

Las tres franjas de tracking pueden seguir visibles y desactivadas, pero no forman parte de este cierre.

## Base que ya está terminada

- Pestañas de medios y codificación.
- Regla temporal, aguja, búsqueda y sincronización con el reproductor.
- Zoom con rueda, desplazamiento horizontal, ajuste al video y ajuste al tramo.
- Barra inferior de navegación y edición del tramo de reproducción.
- Arrastre y recorte de intervalos, ajuste a cuadros y bloqueo.
- Selección múltiple, movimiento conjunto, agrupación, jerarquía y plegado.
- Pausas y orden de dibujos.
- Una fila por código, reordenamiento de códigos y movimiento de eventos entre códigos.
- Grabación/edición de códigos, filtros, combinación, importación y exportación.
- Menús contextuales, atajos, deshacer/rehacer a través de los servicios consumidores.
- Virtualización de filas.
- Captura de cámara local, grabación a archivo y seguimiento básico del borde en vivo.
- Envío de eventos al panel Exportar y exportación como video, contenedor, XML o CSV.

Verificación de esta base el 16 de noviembre: 38 pruebas de línea de tiempo y captura aprobadas.

## Trabajo pendiente, en orden

### LT-1 · Estados visuales de los dibujos — completado

Objetivo: que una barra permita entender el dibujo sin abrir el inspector.

- Añadir al modelo visual los intervalos de transición de entrada y salida.
- Dibujar ambos segmentos dentro de la barra sin cambiar el intervalo principal.
- Mostrar estados no relacionados con tracking: bloqueado, grupo, chroma activo y modo 3D.
- Unificar texto emergente y mensaje de barra de estado: nombre, inicio, fin, duración y estados.
- Conservar legibilidad cuando la barra sea muy corta.

Implementado el 16 de noviembre: la entrada se aclara, la salida se oscurece y las barras muestran indicadores compactos de bloqueo, grupo, chroma y 3D. El texto emergente y la barra de estado incluyen nombre, inicio, fin, duración, transiciones y estados. Las duraciones se leen de las animaciones reales, respetan la demora de entrada y nunca exceden el intervalo del dibujo.

Pruebas:

- transición de entrada, salida, ambas y ninguna;
- segmentos limitados a la duración del dibujo;
- iconos y estados correctos después de editar propiedades;
- selección, bloqueo, agrupación y virtualización sin regresiones.

Verificación: 48 archivos y 669 pruebas de Angular aprobadas; build de producción aprobado. Se conserva el aviso conocido del paquete inicial (538,24 kB) y el estilo de la línea de tiempo permanece dentro del máximo de 8 kB (7,99 kB).

### LT-2 · Cabecera y navegación unificadas — completado

Objetivo: que los avances de medios, codificación, Live y exportación sean visibles desde una sola cabecera, sin copiar la interfaz de Metrica.

- Mantener las pestañas Medios y Codificación actuales.
- Añadir accesos consistentes a Live y Cola de exportación.
- Cada acceso debe revelar o enfocar su panel real; no crear una segunda instancia ni duplicar estado.
- Indicar actividad: Live grabando, cantidad de exportaciones activas y errores.
- Recordar la pestaña o panel enfocado dentro de la sesión.
- Adaptar la cabecera a ventanas estrechas con desplazamiento o menú de desbordamiento.

Implementado el 16 de noviembre: la cabecera reúne Medios, Codificación, Live y Cola de exportación. Live muestra si está grabando, guardando o en error; Exportar muestra trabajos activos o errores. Los accesos despliegan mediante `FlexibleLayoutService` las instancias existentes de Cámara y Exportar, sin duplicar paneles ni colas. El espacio activo se conserva durante la sesión del panel y la cabecera se adapta mediante salto de línea en anchos estrechos.

Pruebas:

- navegación a los cuatro espacios;
- una sola instancia de cada panel;
- indicadores reactivos;
- teclado, foco y tamaños estrechos.

Verificación acumulada: 49 archivos y 671 pruebas de Angular aprobadas; build de producción aprobado. El paquete inicial continúa en 538,24 kB y el estilo de la línea de tiempo en 7,99 kB.

### LT-3 · Línea de Live funcional — P1

Objetivo: pasar de una barra de duración de la grabación a un flujo de captura utilizable.

- Guardar la preferencia «Seguir borde en vivo».
- Sustituir el enfoque al selector de cámara por una ventana real de Ajustes de Live.
- Mostrar estado de fuente, conexión, grabación, errores y tiempo disponible.
- Conectar la señal Live con el reloj que usa codificación para poder marcar eventos mientras se captura.
- Permitir iniciar y terminar un clip desde la línea de Live.
- Permitir guardar el clip en el destino actual, el último destino o una carpeta elegida.
- Definir y mostrar qué ocurre si el clip pide tiempo anterior al inicio de la captura.
- Al terminar una grabación, incorporarla una sola vez al organizador y permitir abrirla.

La captura desde URL o servidor puede implementarse detrás de la misma interfaz, pero debe anunciar disponibilidad real; no se simularán fuentes.

Pruebas:

- cámara disponible/no disponible;
- inicio, parada, cancelación y error de escritura;
- reloj de codificación durante captura;
- creación y guardado de clips;
- reapertura del archivo terminado;
- preferencia persistente y limpieza de recursos al cerrar.

### LT-4 · Cola de exportación integrada — completado

Objetivo: consultar y controlar las exportaciones sin perder el contexto temporal.

- El acceso de cabecera debe abrir el panel Exportar existente.
- Mostrar trabajos pendientes, activos, terminados, cancelados y fallidos.
- Mostrar progreso, secuencia de origen, tramo, archivo de salida y mensaje de error.
- Permitir cancelar un trabajo activo y retirar trabajos terminados.
- Permitir volver a la secuencia y al tramo que originaron el trabajo.
- Evitar una segunda cola: la vista debe consumir el estado de `ExportVideoService`.

Implementado el 16 de noviembre: cada trabajo conserva las secuencias y tramos que lo originaron, incluidos los eventos temporales exportados desde codificación. La cola muestra progreso, estado y errores; permite cancelar, abrir la carpeta, quitar un resultado concreto, limpiar todos los terminados y volver a cada origen. Al volver se abre la secuencia, se pausa el reproductor, se busca el inicio exacto y se revelan Reproductor y Línea de tiempo. Los historiales antiguos siguen cargando sin origen y, por tanto, sin ese botón.

Pruebas:

- cambios de estado y progreso;
- cancelación y error;
- varios trabajos;
- navegación al origen;
- conservación del historial definido por la aplicación.

Verificación acumulada: 49 archivos y 671 pruebas de Angular aprobadas; build de producción aprobado. El paquete inicial queda en 538,78 kB y el estilo de la línea de tiempo continúa en 7,99 kB.

### LT-5 · Contexto visual del medio — cerrado

Objetivo: reconocer el video y orientarse con rapidez sin depender del tracking.

- Mantener la barra con nombre del medio como modo liviano.
- No añadir miniaturas ni forma de onda: no forman parte de la paridad comprobada con Metrica y aumentan complejidad y consumo.
- Se eliminó el servicio de línea de tiempo que no tenía consumidores y el comando nativo exclusivo de forma de onda.
- Se conserva el comando de miniaturas utilizado por la exportación.
- No mezclar aquí rangos de calibración o tracking.

Pruebas:

- barra liviana con y sin video asociado;
- exportación mantiene su generación de miniaturas.

### LT-6 · Consistencia de edición — P2

Objetivo: que todas las modificaciones temporales sigan el mismo contrato.

- Inicio del gesto, vista previa, confirmación o cancelación y un solo paso de deshacer.
- Aplicarlo a arrastre, bordes, tramo de reproducción, transiciones y Live.
- Cancelar correctamente con Escape, pérdida de foco, cambio de secuencia o desmontaje.
- Usar el formateador común de tiempo en regla, menús, inspector, eventos y exportación.
- Persistir solo al finalizar el gesto; el movimiento intermedio no debe escribir repetidamente en SQLite.

Pruebas:

- una operación equivale a un paso de deshacer;
- cancelación no persiste;
- cambio de secuencia durante un gesto;
- formatos coherentes antes y después de 60 minutos.

### LT-7 · Accesibilidad, rendimiento y QA final — P2

- Operación por teclado de pestañas, aguja, barras y tiradores.
- Roles, nombres accesibles, foco visible y contraste de estados.
- Prueba con miles de eventos y dibujos; vigilar DOM, memoria y fluidez del arrastre.
- Prueba en una pantalla pequeña y con escalado de Windows.
- Prueba manual con video real, audio real, cámara real y una exportación simultánea.
- Comprobar cierre y reapertura sin perder preferencias ni dejar cámara, temporizadores o procesos activos.

## Orden de implementación

1. LT-1, porque completa la lectura y edición de dibujos sin introducir servicios nuevos.
2. LT-2, creando una navegación única hacia funcionalidades existentes.
3. LT-4, reutilizando la cola de exportación que ya funciona.
4. LT-3, que es el bloque de mayor riesgo por hardware, reloj Live y clips retrospectivos.
5. LT-5, como mejora configurable para no perjudicar equipos modestos.
6. LT-6 y LT-7 se aplican durante cada bloque y se cierran con una pasada integral.

## Definición de terminado

La línea de tiempo sin tracking estará completa cuando:

- los cuatro espacios sean accesibles desde una navegación coherente;
- los dibujos comuniquen duración, transiciones y estados no dependientes de tracking;
- Live permita codificar y guardar clips reales, no solo grabar un archivo separado;
- la cola permita entender y controlar cada exportación;
- todas las ediciones sean cancelables y produzcan un solo paso de deshacer;
- el modo liviano funcione con 4 GB de RAM;
- pasen las pruebas automatizadas y la prueba manual con video, audio, cámara y exportación real.

### LT-3 · Avance (16 de noviembre): base de la sesión de Live, en curso

Estudio previo en Metrica: `core/services/capture/capture.class.ts` (estados, reloj `liveTime`, cierre con duración final, `_setDuration`, `_finish`), `recorder.class.ts` (clip de captura: inicio `ahora − pre` sin bajar de 0; fin `ahora + post` sin tope), `capture-settings-popup` (fuentes `Device`, `Streaming`, `Server`).

Hecho:
- `LiveCaptureService`: al empezar crea la secuencia del organizador con el medio en `isCapturing` y el archivo final; la duración crece cada 250 ms con cuadros alineados (solo en memoria, como la referencia); al terminar fija la duración final, quita `isCapturing` y guarda una sola vez; si no se grabó nada, la quita.
- El panel de captura usa esa sesión: la secuencia aparece al empezar y ya no se importa al terminar (se quitó `importCapturedVideo`).
- Pruebas: 7 de la sesión y 3 del panel. Total: 50 archivos y 679 pruebas.

Pendiente de LT-3, por orden de dependencia:
1. Codificar durante la captura: el pad usa `playback().time`; hay que llevar el reproductor de codificación al reloj de Live (hoy solo existe `allowLive`/`setLive`).
2. Clips desde Live: el archivo final no existe hasta terminar (Tobby escribe un temporal `.grabando.webm` y remuxa al final), así que los clips deben referenciar el archivo final con `isCapturing`.
3. Ventana real de Ajustes de Live (hoy es el selector de cámara del panel).
4. Preferencia «Seguir borde» guardada en ajustes, y recuperación tras un cierre (Metrica guarda duración y URL en metadatos).
5. Fuentes URL y servidor: no se implementan; deben anunciarse como no disponibles.

### LT-3 · Cierre de los cinco puntos (16 de noviembre)

1. **Codificar durante la captura:** `LiveClockService` lleva el reproductor de codificación al reloj de Live (`setLive`, `setTimeLive`, salto al final en cada tick) y la secuencia de la captura se abre sola en la app. Al terminar vuelve al modo normal y conserva la posición.
2. **Clips desde Live:** un clip guardado durante la captura apunta al archivo final sin copiarlo, con `isCapturing`. Su inicio es `ahora − pre` sin bajar de 0; su fin no se recorta al momento actual. Al terminar la captura, cada clip se cierra con la duración final y su fin pedido, sin pasar del final real.
3. **Ajustes de Live:** ventana real (`<dialog>`) con la cámara, el audio (solo vídeo), el estado de la captura y la preferencia de seguir borde.
4. **Preferencia y recuperación:** «Seguir borde» se guarda en los ajustes de la app. La duración se guarda cada 2 s en los metadatos en curso; al abrir un proyecto, las capturas que quedaron a medias se cierran con lo guardado (`recording_recover` reempaqueta el temporal si existe; si no hay nada, la secuencia se quita).
5. **URL y servidor de captura:** aparecen en la ventana como no disponibles, con el motivo.

Pruebas: 51 archivos y 688 pruebas de Angular aprobadas; `cargo test` del comando de recuperación aprobado. Pendiente de verificación manual: grabar con una cámara real, codificar durante la captura y guardar clips mientras se graba (no se pudo en este equipo).

### Live como Metrica (avance, 16 de noviembre)

Replicado en Tobby:
- **Pausar y reanudar grabación:** la grabación se pausa sin cerrar el archivo (`MediaRecorder.pause/resume`); el tiempo se congela y al reanudar sigue desde donde se quedó; la codificación no marca eventos en pausa; se puede terminar desde pausa.
- **Crear nueva captura:** deja la vista lista y abre los ajustes de fuente para la siguiente captura; no interrumpe una grabación en curso.
- **Zoom al grabar:** con «Seguir borde» activo, al empezar a grabar la vista muestra el tramo desde 15 s antes del inicio con una ventana de 60 s, y después sigue la aguja.

Pendiente, con decisión previa:
- **Vista previa grabada mientras se graba (HLS):** Metrica segmenta el stream con FFmpeg y lo reproduce con HLS. En Tobby requiere segmentar en Rust y añadir un reproductor HLS (dependencia nueva).
- **Fuentes URL y servidor de captura:** URL se podría leer con FFmpeg; servidor de captura usa el protocolo de Metrica, que no está en Tobby.

Pruebas: 51 archivos y 692 pruebas de Angular aprobadas; build aprobado. Pendiente de verificación con cámara real.

### Live · Fase 1: dispositivos DirectShow (16 de noviembre)

Hecho:
- `services/capture_devices.rs`: lista de dispositivos (`capture_device_list`) con nombre, nombre alternativo, tipo (vídeo/audio) y marca DeckLink; formatos (`capture_device_settings`) leídos de `ffmpeg -list_options` y limpiados como `sanitizeSource` de Metrica (redondeo a 2 decimales, orden por ancho, alto y cuadros, sin duplicados por etiqueta). La etiqueta es `Nombre (WxH@fps fps)`, igual que `getSourceName`.
- `CaptureDevicesService` en el frontend, y en Ajustes de Live la sección «Dispositivo DirectShow» con la lista de dispositivos y el selector de formato. Al elegir una cámara se cargan sus formatos y se deja seleccionado el primero (el de mayor resolución y cuadros).

Verificado:
- 4 pruebas de Rust con salida real de FFmpeg del equipo; 3 pruebas del servicio en Angular; 695 pruebas en total.
- En la app, con la webcam real del equipo: la lista coincide con FFmpeg y los formatos aparecen en la ventana.

Cerrado en la fase 2 (abajo): usar el formato elegido al grabar, micrófono como fuente, recordar dispositivos entre sesiones y avisar cuando se desconecta una cámara.

### Live · Fase 2: grabación DirectShow con FFmpeg (16 de noviembre)

Hecho:
- `services/live_recorder.rs` (versión actual, como Metrica): una captura por sesión. Dos procesos de FFmpeg leen la cámara y el micrófono en crudo; Rust descarta los datos mientras está en pausa y entrega el resto a un único codificador (video por stdin, audio por socket TCP local). El MP4 es fragmentado (legible mientras se escribe). Comandos: `live_start`, `live_pause`, `live_resume`, `live_status`, `live_stop`.
- `LiveCaptureService`: la línea de tiempo sigue los cuadros que reporta `live_status` (no el reloj), la pausa no entra en el archivo ni en la línea de tiempo, y al terminar la duración es la del archivo (ffprobe). Si la captura se detiene sola (cámara desconectada), se cierra lo grabado y se muestra el motivo.
- Codificador: se prueba una vez por ejecución `h264_nvenc`, `h264_qsv` y `h264_amf`; si ninguno responde, `libx264` con preset `ultrafast`. Motivo: en este equipo x264 `veryfast` va a 0.74–0.84× de tiempo real con cuadros de la cámara y la cámara descarta cuadros; `ultrafast` va a ~3×, y AMF (GPU integrada) a ~1.4×.
- Ajustes de Live: cámara DirectShow, formato, y micrófono («Sin audio» o un dispositivo). La selección se guarda en `CaptureLocalStorage.selection` y se restaura al abrir la app; si la cámara guardada no está conectada, se avisa en el panel.
- El panel suelta la vista previa del navegador antes de grabar, porque la cámara DirectShow es exclusiva.

Verificado:
- `cargo test -p app`: 57 pruebas pasan y 1 queda ignorada (la de cámara real, que requiere hardware). Con la webcam real se grabó antes de conectar la capa de Angular.
- `ng test`: suite completa en 702 de 702. Un fallo puntual de `animation-engine.spec.ts` apareció en dos ejecuciones y no se reprodujo después; el spec pasa en `HEAD` y en el árbol de trabajo.
- `ng build` compila; quedan los avisos de presupuesto que ya existían.

Historial: la versión por segmentos (un FFmpeg por pausa) perdía el arranque de la cámara en cada reanudación (0.4–1 s). La versión actual lo evita: la cámara se abre una vez por captura.

Verificado con cámara real (sesión continua, 3 s + pausa 2 s + 3 s):
- Solo video: 149 cuadros = 4.967 s de archivo; los cuadros coinciden exactamente con la duración. La pausa no entra.
- Con micrófono «Micrófono (Realtek(R) Audio)»: flujos `video` y `audio`, 156 cuadros = 5.200 s.
- Arranque: el primer cuadro llega ~1 s después de pulsar grabar. Ocurre una vez por captura. En Metrica la fuente ya está abierta cuando se graba.

Grabación de 90 s con cámara y micrófono (antes de la fase 3): 2657 cuadros a 30,00 fps; video y audio con la misma duración (88,57 s). No hay deriva de duración. La coincidencia de contenido (sonido con imagen) no está medida: necesita un evento marcado.

### Live · Fase 3: fuente abierta, vista previa, URL, servidor, inactividad y codificación (16 de noviembre)

Hecho (como Metrica):
- **Fuente abierta de forma continua.** `live_open` abre la fuente y la deja entregando; `live_start` solo conecta el codificador; `live_stop` cierra el archivo y la fuente sigue; `live_close` la suelta. Se pueden hacer varias capturas sin reabrir.
- **Vista previa.** El FFmpeg de la fuente entrega además un MJPEG de 480 px a 10 fps por TCP local; Rust guarda el último JPEG y `live_preview` lo devuelve como bytes. Se ve antes de grabar, grabando y en pausa.
- **Fuentes.** Dispositivo (DirectShow), transmisión por URL (con sondeo `live_probe_url`: video más ancho y audio más cercano a 44,1 kHz estéreo) y servidor de captura RTMP (`-listen 1`; `live_server_address` da la dirección con la IP local). URL y servidor se normalizan a tamaño y cuadros fijos.
- **Inactividad.** `live_status` informa los ms sin cuadros; con 45 s sin señal mientras se graba (la pausa no cuenta) la captura se detiene con aviso.
- **Codificación.** Modo Automático (calidad Alta) o Manual, cinco calidades y bitrate en Mbps. Estimación con la fórmula de Metrica: ancho × alto × fps × factor × 0,025 (factores 10 / 6,5 / 4,8 / 3 / 1,5).
- **Audio robusto.** Si el micrófono no abre, se avisa al abrir la fuente. Si el audio se corta a mitad, la captura sigue solo con video y se avisa. Al terminar, el canal de audio se cierra primero, para que nada quede bloqueado.
- Un keyframe por segundo (`-g`), para que el MP4 fragmentado quede legible con ~1 s de retraso.

Verificado con pruebas reales (ignoradas por defecto, requieren hardware o red local):
- Cámara: lista en ~1,5 s; vista previa antes de grabar y en pausa; 3 s + pausa 2 s + 3 s = 5,967 s y 179 cuadros (ya no se pierde el arranque); segunda captura de 2,000 s sin reabrir.
- URL (archivo local a ritmo real): sondeo 640×360 a 25 fps con audio; captura de 4,18 s con video y audio.
- Servidor RTMP (publicando con FFmpeg a 127.0.0.1): señal en 1,8 s; captura de 4,09 s a 1280×720 con audio; al cortar la transmisión el estado lo informa.
- Inactividad: sin señal, el contador crece.
- `cargo test -p app`: 67 pasan, 6 ignoradas. `ng test`: 724 de 724. `ng build` compila.

Sin verificar o pendiente:
- **Micrófono DirectShow en la fase 3:** el dispositivo dejó de abrir en este equipo durante la sesión (FFmpeg directo: «Could not find output pin»), así que la prueba con micrófono no se pudo repetir. El mismo camino de audio sí pasó con URL y RTMP.
- **App en ventana:** no se pudo automatizar (WebView2 no activa la depuración remota y el control de escritorio no reconoce la app). Falta la prueba manual: abrir fuente, ver la vista previa, grabar, pausar y terminar.
- **Retroceder en lo grabado mientras se graba:** implementado, sin probar en la ventana de la app. Siguiendo el vivo, el reproductor muestra la vista previa de la fuente con la marca «EN VIVO». Si el usuario salta más de 0,5 s por detrás del borde, `LiveClockService` deja de seguir el vivo (como `_onSeek` de Metrica), el reproductor carga el archivo tal como está y aparece «Ir al vivo». Cuando la reproducción llega al final de lo cargado y hay más de 1,5 s nuevos, el archivo se vuelve a cargar (`?live=N`; el protocolo de Tauri ignora el parámetro). Comprobado en Chromium con un MP4 fragmentado que FFmpeg escribía en tiempo real: carga con la duración del momento (10,03 s), permite buscar, no crece solo y al recargar ve lo nuevo (18,03 s). Límite: lo revisable va ~1 s por detrás de la captura (un fragmento por keyframe).
- **Servidor sin audio:** si se marca «trae audio» y quien publica no envía audio, FFmpeg falla. El formato de recepción es fijo (1280×720 a 30 fps).
- **Cortafuegos:** el servidor escucha en todas las interfaces; Windows puede pedir permiso la primera vez.
- LT-6 (consistencia de edición) y LT-7 (accesibilidad, rendimiento y QA): sin empezar.
