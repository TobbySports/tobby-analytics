# services/ — estado del trabajo inspirado en Metrica Nexus

Tobby es una aplicación de análisis de vídeo deportivo. Nexus sirve como referencia funcional. La persistencia, el panel de codificación y las integraciones nuevas se implementan para Tobby. El trabajo previo contiene modelos y utilidades portados; sus comentarios conservan la procedencia. El proyecto utiliza dos capas.

- **Rust** — `desktop/src-tauri/src/services/` (+ crates `core-db`, `tracking-engine`):
  datos/SQLite, disco, video/imagen (FFmpeg/OpenCV), red, procesos pesados.
  Cada modulo expone `#[tauri::command]`.
- **TS** — `frontend/src/app/core/services/` (mismos nombres de carpeta que Metrica):
  estado de UI, coordinacion de pantalla, canvas/three.js, atajos, popups.
  Llama a Rust con `invoke` (patron `database/base-database.ts`).

Estimacion: ~20k lineas a Rust (23%), ~66k se quedan en TS.

## Fases

| Fase | Contenido | Estado |
|---|---|---|
| 0 | Estructura `services/` Rust/TS + tests | hecho |
| 1 | `database/` completo (document store por workspace, cache + indices + defaults + validacion en TS, reparar/restaurar en Rust, `DatabaseService` con consumidores) + todos los `local-storage/` (por usuario, sincronizados entre ventanas) | hecho |
| 2 | Base TS: entity (grupos, seleccion, portapapeles, deshacer), event-manager, undo-redo, shortcut (detector propio), language (i18n propio), popups bloqueantes y de instancia unica, context-menu, notificaciones, status-bar, hint, component-ref, user-action | hecho |
| 3a | `organizer/`: containers, timelines, arbol y orden, workspaces (crear/abrir/cerrar/reparar), importar videos/imagenes (ffprobe en Rust), slides y pizarras, portapapeles, recortes, navegacion | hecho |
| 3b | Codificación por timeline, importación XML/CSV, unión de secuencias, panel, intervalos, filtros y recortes por evento | hecho |
| 4 | `playback/`: reloj de reproducción, coordinador de reproductores, puente con el organizador, sincronización entre ventanas, `<video>` sincronizado, media-data-player | hecho (surface pasa al tracking) |
| 5 | `rendering/` sin tracking. 5a núcleo (motor, cámara, orden, renderer base, vídeo como textura, conexión con el reproductor) | hecho (5a, 5b, 5c-1 a 5c-4, 5d y 5e) |
| 6 | `annotation/`, visualization, showcase, canvas, **flexible-layout** (paneles acoplables) | hecho (ver decisiones; tracking y Surface siguen aplazados) |
| 7 | export-*, video-conversion, thumbnail (FFmpeg en Rust) | código y pruebas dirigidas aprobados; prueba completa en la ventana aplazada por decisión del usuario |
| 8 | capture, recording, chroma-key, communication, user, module-manager, menu-bar, new-features | en curso |

## Para despues: tracking manual y automatico

Hay placeholders creados (archivos con `export {}` o `//! PENDIENTE`) para no perderlos de vista:

| Metrica | Placeholder TS | Placeholder Rust |
|---|---|---|
| `player-tracking.service.ts` (+utils) | `core/services/player-tracking.service.ts` | `services/tracking/player_tracking.rs` |
| `automated-tracking-data.service.ts` | `core/services/automated-tracking-data.service.ts` | `services/tracking/automated_tracking.rs` |
| `field-tracking.service.ts` (+utils), `local-storage/field-tracking-local-storage.ts` | mismos nombres | `services/tracking/field_tracking.rs` |
| `rendering/binary-data/*` (10), `binary-data.utils.ts` | mismos nombres | `services/tracking/binary_data.rs` |
| `rendering/annotations/track-*`, `field-calibration`, `field-homography` | mismos nombres | — |
| `rendering/inputs/track-*`, `field-homography-input` | mismos nombres | — |
| `rendering/visualizations/track-*`, `object-tracking*`, `object-calibration`, `field-homography*` | mismos nombres | — |
| `rendering/animations/field-homography-animation-params.data.ts` | mismo nombre | — |

Los renderers que aceptan un objeto trackeado (circle, ring, halo, trail, radar...)
se portan, con el enganche a tracking como interfaz opcional sin implementar.

## No aplica (por ahora)

`analytics/` y `debugging/` (ver su README), `docsbot-widget`, `profilwell`,
`cloud`, `take-the-tour`: son integraciones o herramientas propias de Metrica.

## Decisiones de Fase 1

- Persistencia: `<carpeta workspace>/databases/documents.sqlite3` (documentos
  JSON por tipo) y `storage.sqlite3` en la carpeta de datos de la app.
- Los comandos CRUD tipados anteriores (`create_container`, ...) se quitaron:
  los reemplaza el document store generico.
- `DatabaseService` no muestra popups: expone `taskProgress$` (reparar /
  restaurar) y `errors$`; los usan los servicios de popups y notificaciones
  de la Fase 2.
- `DefaultShortcuts` (atajos por defecto) se tomo de Metrica como punto de
  partida; es una decision de producto de tobby y se puede cambiar.
- Visualizaciones: sin miniaturas por defecto hasta que tobby tenga presets propios.

## Decisiones de Fase 2

- Sin librerias nuevas: el detector de atajos (`libs/shortcuts.ts`) reemplaza
  a `shortcuts`; `LanguageService` carga `public/i18n/<idioma>.json` en vez de
  usar ngx-translate; lodash se reemplazo por `utils/object.utils.ts`.
- Popups de instancia unica y pistas sin Ionic: los servicios manejan la pila
  y exponen observables (`stack$`, `visibleHints$`); los dibuja un componente
  anfitrion cuando se arme la UI.
- `flexible-layout` pasa a la Fase 6: depende de golden-layout (paneles
  acoplables) y de los paneles (organizer, timelines, canvas) que todavia no
  existen. Las pistas lo usan a traves de `HINT_LAYOUT_CONTROLLER`.
- `blocking-popup.utils` (pedir permiso para tareas largas / convertir video)
  pasa a la Fase 7: depende de video-conversion y del servicio de timelines.
- Actualizar los atajos del menu nativo (Metrica: `updateShortcuts`) va con
  `menu-bar` (Fase 8).
- No aplican: `mobile-layout` (tobby es solo escritorio) y `angular-locator`
  (localizador global de servicios; en Angular se usa `inject()`).
- Correccion respecto de Metrica: pegar no descarta el grupo de origen si
  alguien lo estaba usando.
- Idiomas: ingles y espanol (`public/i18n/en.json`, `es.json`).

## Decisiones de Fase 3a

- Metadatos de video/imagen con `ffprobe` desde Rust (`services/media.rs`,
  comando `probe_media`). Requiere FFmpeg instalado (o `TOBBY_FFPROBE`). En la
  Fase 7 se puede cambiar por FFmpeg como libreria sin tocar el frontend.
- Dialogos de abrir/guardar con el plugin oficial `tauri-plugin-dialog`
  (`FileDialogService`).
- El organizer se conecta con anotaciones, codificacion, reproduccion y
  paneles por interfaces (`organizer-bridges.ts`); esas fases las implementan.
  Sin ellas, carpetas y timelines funcionan solos.
- No se porta: importar playlists de Play2 / containers `.pl3container`
  (compatibilidad con Metrica), enviar a Nexus Mobile (producto de Metrica),
  sincronizacion entre ventanas `data-ipc` (va con las ventanas, Fase 6).
- Correcciones respecto de Metrica: copiar un media conserva sus superficies;
  deshacer una actualizacion mixta (carpetas + timelines) respeta el orden de
  los cambios.


## Decisiones de fase 3b

- Cada proyecto mantiene sus datos en SQLite. Los cambios relacionados de codificación (incluidos vínculos, etiquetas y eventos) se persisten en una transacción. El organizador copia los identificadores y sus referencias, comparte pertenencias entre timelines y restaura los datos al deshacer un borrado.
- El panel de Tobby permite crear y reordenar códigos, añadir texto y etiquetas, configurar inclusión o exclusión automática de etiquetas y marcar eventos por instante o intervalo. Los tiempos de la interfaz se expresan en segundos; los documentos usan milisegundos.
- Rust lee XML de intercambio con `ROWS/row` y `ALL_INSTANCES/instance`, y CSV de eventos UTF-8. El CSV requiere `code,start,end` en segundos, admite la columna `notes` y respeta los campos entrecomillados. Un CSV de totales carece de intervalos y el importador lo rechaza.
- La unión ordenada o flexible se calcula en Rust. TypeScript conserva la selección, las etiquetas y las notas y utiliza el organizador para crear un timeline por evento. La codificación de archivos de vídeo pertenece a la fase 7.
- Se retiraron el conversor de modelos de Nexus, el codificador específico del proveedor y los controles exclusivos de su migración y tour. Se comprobó que las bases de producción se crean en Tobby, y se corrigieron las carpetas de medios y el directorio de distribución Angular que usa Tauri.
- La edición gráfica en el lienzo corresponde a la fase 5. La fase 4 conecta el tiempo de marcado con el reproductor. El tracking sigue aplazado.

## Decisiones de fase 4

- Diseño propio de Tobby: el reloj (`Playback`) es la fuente de verdad del tiempo y el `<video>` HTML lo sigue (`MediaElementSync`). No se usa un motor nativo de decodificación: a velocidades que el navegador soporta el vídeo reproduce solo y se corrige si se desfasa más de 250 ms; en reversa o por encima de 16x avanza frame a frame.
- Rust solo habilita archivos concretos para el `<video>` (`allow_media_file`, protocolo de assets de Tauri con alcance vacío por defecto): únicamente medias de vídeo, audio o imagen que existan. La vista nunca tiene acceso libre al disco.
- `MetaPlaybackService` crea y cierra reproductores, sabe cuál está enfocado (en general y por tipo), corre un único bucle de animación y registra los atajos del enfocado. Implementa el puente `ORGANIZER_PLAYBACK_BRIDGE`, así que abrir un timeline en el organizador lo carga en el reproductor.
- La sincronización entre ventanas usa eventos de Tauri con origen propio para ignorar el eco; cada tipo de reproductor filtra los mensajes por tipo de timeline. Las preferencias (silencio, resolución, retardo) solo las guarda el reproductor principal de la ventana principal, y no se reescriben al leerlas al arrancar.
- El panel de codificación marca eventos en el tiempo del reproductor (ya no se escribe a mano) y cada evento de la tabla tiene "Ir" para saltar a su inicio.
- `surface` (superficies de campo) depende de los datos de tracking: pasa con el tracking, que sigue aplazado. La vinculación con paneles acoplables (flexible-layout) llega en la fase 6.

## Decisiones de fase 5a

- Motor de dibujo con three.js 0.171 (librería abierta, licencia MIT; no es de Metrica ni de Nexus). Sin librerías, APIs ni enlaces de Nexus.
- `RenderEngine` junta las escenas 2D/3D, las ordena (fondo, medias, anotaciones por grupo, ayudas de edición arriba), maneja la cámara 2D (zoom sobre el cursor, desplazamiento, encuadrar contenido, escala fija al redimensionar) y solo dibuja cuando algo cambió. El acceso a WebGL va detrás de la interfaz `GpuRenderer`, así la lógica se prueba sin GPU.
- `BaseObjectRenderer` es la base de todo lo que se dibuja: ciclo de vida, grupo raíz y de anclaje, jerarquía padre-hijo con opacidad heredada, orden y banderas de edición/chroma key. El seguimiento por tracking queda fuera (sigue aplazado).
- El vídeo se dibuja como textura del mismo `<video>` que sincroniza el reproductor (`VideoRenderer`), centrado en el lienzo con bandas negras parejas y respetando la rotación del archivo. Si el equipo no tiene WebGL2 se muestra el `<video>` directo.
- El bundle inicial pasa de 500 KB a ~909 KB por three.js (aviso de presupuesto, no error). Se puede cargar el motor bajo demanda más adelante.

## Decisiones de fase 5b

- Las canchas son datos: cada deporte calcula sus puntos clave y una lista de trazos (`moveTo`/`lineTo`/`arc`, continuos o punteados), puntos (penales) y textos (yardas). El mismo dibujo sirve para WebGL (`samplePath` → líneas de grosor fijo en pantalla) y para un Canvas 2D (`drawFieldOnCanvas2d`).
- 21 deportes con medidas reglamentarias (públicas), las mismas que `FieldType::size` en Rust. Solo se pueden cambiar las medidas donde el reglamento lo permite (fútbol, fútbol sala, gaélico, rugby, béisbol y la cuadrícula personalizada).
- `Field3dRenderer`: cancha en 3D sobre el vídeo; coincide con la imagen cuando la cámara esté calibrada (calibración = tracking, aplazado).
- `FieldRadarRenderer`: radar con escena propia, fondo con margen, cancha a lo alto del lienzo en 2D o cámara virtual en perspectiva, y las anotaciones 3D visibles en vídeo y radar, solo radar o solo vídeo. Los jugadores y el balón vienen de una `RadarTrackSource` que implementará el tracking; sin fuente se ve solo la cancha.
- Los números (yardas, dorsales) se dibujan como texturas de texto propias; el motor de texto completo llega en la 5c.
- Utilidades de color propias (`color.utils.ts`): leer colores CSS, transparencia y color de contraste.

## Decisiones de fase 5c-1 (infraestructura de visualizaciones)

- Geometría propia para líneas y flechas, sin librerías externas de curvas: utilidades de curvas (`curve.utils.ts`: suavizado a mano alzada, curvatura, arco en altura, recorte por progreso, guiones) y una "cinta" (`ribbon-geometry.ts`) con U a lo largo y V a lo ancho, opcionalmente con grosor.
- Curvas con densidad adaptativa propia (`subdivideQuadratic`): cada tramo se parte en dos hasta separarse de la recta menos que la tolerancia (0,0005 del alto del lienzo, medio píxel en 1000 px), con un tope de 12 divisiones. Más puntos en los giros cerrados, pocos en los tramos casi rectos. Se tomó la idea de la librería pública `adaptive-quadratic-curve` sin agregarla como dependencia; `@freder/piecewise` (sin licencia declarada) y `ramda` se descartaron.
- `RibbonLineMaterial`: shader propio con color, transparencia, bordes difuminados, guiones, dibujo progresivo y desvanecido desde el inicio.
- Transiciones deterministas (`RendererAnimationEngine`): el valor depende solo del tiempo del reproductor (o del reloj acumulado en vivo), así que arrastrar la aguja siempre da lo mismo. Entrada, salida, bucle (normal, ida y vuelta, reversa; con demora y oscilación), keyframes; prioridad salida > entrada > bucle; pausado justo en el borde se ve el estado final. La opacidad se aplica directo y el resto queda en `animationDatas` para cada visualización.
- Curvas de aceleración propias (`easing.ts`): lineal y las 30 clásicas (arranque suave, frenado suave y ambos, en versiones cuadrática, cúbica, cuártica, quíntica, seno, exponencial, circular, con retroceso, elástica y con rebote), con nombres en español para el selector. Cada transición puede tener la suya (por defecto lineal, como en la práctica Metrica).
- Animaciones de un solo uso: al terminar (o si el tiempo salta más allá del final) se retiran solas, el objeto vuelve a su valor normal y avisan una vez con `onComplete`.
- `RendererController` (por tipo) compara opciones anteriores y nuevas y aplica solo lo que cambió; `RenderingController` reparte por tipo de componente y admite varios controladores por tipo. Ya registrados: lienzo, vídeo, cancha 3D y radar.
- El motor de animaciones con GSAP de fases anteriores queda para animaciones libres de la interfaz; las transiciones de anotaciones usan el motor nuevo.

## Decisiones de fase 5c-2 (dibujo)

- Sin tracking, los puntos de una línea vienen de sus opciones (relativos a la posición). En Metrica cada punto era una pista de tracking; cuando se retome el tracking, un punto podrá seguir a un jugador reemplazando su posición.
- Cada tramo es una curva cuadrática con densidad adaptativa: en 2D `curvature` corre el vértice a lo largo y `height` arquea siempre hacia el mismo lado de la pantalla; en 3D `height` es la altura del arco, `curvature` lo corre al costado y `heightCenter` levanta una punta.
- La línea se arma como cinta (ancho, grosor en 3D salvo `isPlanar`, guiones, bordes difuminados) con punta de flecha simple o repetida (tipo "dinámica"); una sombra aplastada al suelo (en 2D corrida 3 px hacia abajo si no se levanta); y relleno si es cerrada (pleno, rayas o cuadros, con tamaño y giro). Las transiciones `curveIn`/`curveOut` la dibujan o la borran de a poco; `tMax` limita cuánto se ve.
- Línea, polígono (sin flecha, con relleno) y mano alzada (suavizada, sin sombra, flecha y punteado opcionales, desvanecido desde el inicio).
- Círculo o elipse con relleno y borde (el borde es una fracción del radio, un poco más ancho en 3D). Forma plana (rectángulo, triángulo, hexágono, círculo) con esquinas redondeadas, borde de grosor fijo en pantalla y relleno pleno, esfumado o en degradado; el anclaje se mide en su tamaño.
- El arrastrador pasa a la 5c-4: copia una región del vídeo, igual que la lupa.
- Sin `bezier-control-points` ni `lodash` (que usa Metrica aquí): curvas y comparaciones propias.

## Decisiones de fase 5c-3 (texto e imagen)

- Texto con la librería pública `troika-three-text` 0.53.0 (MIT), elegida por el usuario: texto SDF nítido con cualquier zoom, contorno, espaciado, interlineado, alineación y ancho máximo. **No** se usa `@metrica-sports/troika-three-text`, el fork propio de Metrica. Se fijó la 0.53.0 (julio 2026) en vez de la 0.53.1 (8 días de antigüedad). troika no declara sus tipos en `package.json`: hay una declaración mínima en `src/types/troika-three-text.d.ts`.
- Fuente Inter local (paquete público `@fontsource/inter`, licencia OFL), normal y negrita en `.woff`, copiada a `assets/fonts`: troika sin fuente la bajaría de internet.
- Variables de texto propias (`%timer%`, `%countdown.1+5:00%`, `%title%`, `%notes%`, `%tags%`, `%speed…%`, `%distance…%`, `%distance-covered…%`, `%dimension…%`, `%name…%`). Las que dependen del tracking muestran un valor neutro hasta que exista; las unidades salen de `units.model`.
- Slide (color de fondo e imagen que entra entera), pizarra táctica (fondo e imagen, cancha en perspectiva y la cámara 3D del lienzo copiada de la cancha para que las anotaciones 3D se apoyen en ella), sprite (fijo o animado; los cuadros avanzan con la transición `sprite`; orientación de frente o en perspectiva) y grupo (sus hijos heredan posición, escala y opacidad).
- Imágenes animadas (GIF, APNG, WebP) con `ImageDecoder`, la API del navegador, sin librerías; si no está disponible se usa la imagen fija. Las imágenes del disco se cargan por la URL que habilita Rust.
- Descripción de clip: título, notas y etiquetas apilados sobre un fondo opcional, con los ajustes de `ClipDescriptionSettings`; va encima de las anotaciones.
- Marca de agua: no hay ninguna. El logo de Metrica (incrustado en su código) no se usa. Existe `WatermarkRenderer` para dibujar una imagen propia del usuario abajo a la derecha; se conectará con la exportación (fase 7).
- Sprites de transición: una transición con contenedor `sprite` y `data.options` (imagen, tamaño…) crea un sprite colgado de la anotación (no seleccionable, dibujado encima como animación). En entrada, salida o un solo uso se ve solo dentro de la ventana de su transición; en bucle, siempre. Sus cuadros siguen el progreso, y se elimina al cambiar las transiciones o al quitar la anotación. No hace falta catálogo: la imagen la pone quien arma la transición.
- Números de la cancha (yardas) y dorsales del radar con texto SDF de troika (fuente Inter local), del color de las líneas o de contraste con el equipo; cambiar el color del equipo actualiza sus dorsales. Se quitó la textura de canvas que se usaba antes.

## Decisiones de fase 5c-4 (efectos)

- Marcadores: anillo (aro o arcos con huecos, ancho y grosor en 3D; la transición `width` lo ensancha), halo (aro en el suelo y una pared de luz que se esfuma hacia arriba), radar (barrido de un cuarto de círculo que gira con una transición en bucle de `rotation`) y forma 3D (cubo, esfera o cilindro). Sin tracking quedan donde se ubican; con tracking seguirán al jugador.
- Lupa: amplía la zona del vídeo donde está, con borde y sombra, usando la misma textura del vídeo (sin copiar píxeles). `zoom` define cuánto se ve.
- Arrastrador: recorta al jugador del césped por color y lo lleva a otro punto; en el origen queda un fantasma con `sourceOpacity`. El color del césped se mide una vez leyendo una zona chica del vídeo (histograma propio, sin librerías) y se vuelve a medir si se mueve el origen. Las transiciones `moveIn`/`moveOut` lo trasladan.
- Chroma key: vuelve a dibujar el vídeo encima de las anotaciones que lo usan, salvo los colores recortados (hasta 32, con umbral y suavizado), para que líneas y círculos "pinten el suelo" por debajo de los jugadores. Tiene vistas de edición (máscara en blanco y negro o recorte en color). Es un shader propio sobre la textura del vídeo; no necesita OpenCV ni FFmpeg. Se mantiene (decidido con el usuario).
- Estelas (rastro y trayectoria futura), fuera de juego y tamaño de equipo leen sus datos de `context.trackingSource` (`TrackingOverlaySource`: recorrido de lo seguido, rectángulo de cada equipo y alto de la cancha). Hasta que exista el tracking no hay fuente y quedan ocultos; la lógica (ventana de tiempo, simplificación Douglas-Peucker propia, cálculo del fuera de juego, orden por área) ya está probada con fuentes simuladas.
  - Rastro: del inicio hasta ahora, sin flecha ni sombra; `tOpacity` lo desvanece desde el extremo viejo. Trayectoria futura: desde ahora hasta el final, con flecha. `curveIn`/`curveOut` los dibujan o borran.
  - Fuera de juego: el local ataca hacia la derecha; línea del último defensor rival, línea del atacante más adelantado y zona entre ambas. Con `automaticColor` la de ataque es roja en fuera de juego y verde si no.
  - Tamaño de equipo: un rectángulo por equipo (el más chico encima) con largo y ancho en metros (texto SDF); `team` decide cuál va primero.
- Superficie (`Surface`) queda con el tracking: depende de la calibración del campo.
- Controladores registrados: anillo, halo, radar, forma 3D, lupa, arrastrador, chroma key, rastro, trayectoria futura, fuera de juego y tamaño de equipo.


## Revisión previa a 5d · 10 de noviembre de 2026

- Verificación del frontend tras las correcciones: 20 archivos y 345 pruebas aprobadas. Build de producción aprobado, con aviso de presupuesto inicial de 932,29 kB frente a 500 kB. Se conservó el presupuesto para mantener visible el consumo del bundle.
- Regresiones corregidas: puntos independientes en la fábrica del arrastrador; muestreo de píxeles desde su origen; retorno completo al origen en la salida; renovación del color al cambiar el media; limpieza del chroma al perder los ajustes del media; opacidad del chroma; suavizado GLSL con bordes válidos; actualización por avance del reloj aunque no haya transiciones; restauración del destino GPU incluso ante errores.
- Coordenadas de vídeo: conversión inversa con la matriz real del plano y transformación UV compartida por lupa, arrastrador y chroma. Pruebas para giros de 0, 90, 180 y 270 grados.
- El renderer denominado Offside compara los extremos de los equipos. Su resultado es una aproximación geométrica. Para evaluar la posición reglamentaria se necesitan datos individuales, el penúltimo adversario, el balón, la mitad del campo y el instante del pase. La regla de referencia está en https://www.theifab.com/laws/latest/offside/. Su conexión funcional queda con el tracking.
- La 5d corresponde a la entrada con ratón. Este árbol contiene los puntos de integración `addSelectableObject` y `removeSelectableObjects`, pero el controlador de entrada todavía está pendiente. La revisión cubre el código existente hasta 5c-4.
- Las pruebas de render utilizan GPU y vídeo simulados. La comprobación visual de shaders, oclusión y vídeo real en WebView2 sigue pendiente. El intento de arranque headless de Edge en este entorno no produjo un resultado comprobable.


## Decisiones de fase 5d (entrada con ratón)

- `CanvasInputController` concentra la entrada de cada lienzo. Se conecta desde `PlaybackCanvasController`, registra las mallas que exponen los renderers y se desmonta junto con el reproductor.
- La elección de objetos usa raycasting de three.js con la cámara 2D, 3D o propia de cada escena. Respeta visibilidad heredada, bloqueo de grupos, posibilidad de seleccionar, prioridad de entrada y orden de dibujo. La selección simple o múltiple (Shift/Ctrl/Cmd) expone un observable y elimina las referencias al destruir o cambiar los objetos.
- Los gestos de edición emiten inicio, desplazamiento total en el plano 2D, fin y cancelación, con el objeto y punto de intersección. Los consumidores de anotaciones y del panel gráfico los convertirán en cambios persistentes y operaciones de deshacer en las fases 6 y 5e. La capa de entrada conserva el mismo contrato cuando el lienzo está en modo de lectura.
- En el reproductor: clic sobre el vídeo para reproducir o pausar; rueda para ampliar sobre el cursor; botón central o espacio más arrastre para desplazar; doble clic para restablecer el encuadre; Escape para cancelar el gesto. Las coordenadas se calculan con el tamaño CSS, independientemente de la resolución del dibujo. Redimensionar mantiene el desplazamiento relativo al vídeo.
- Captura del puntero durante el arrastre; liberación y cancelación al perder el foco, recibir cancelación del dispositivo, cambiar de timeline o desmontar el lienzo. Se conserva la tecla espacio al terminar un arrastre normal. Los listeners y las referencias se liberan al cerrar el reproductor.
- Calidad al ampliar: se reutiliza la textura original del vídeo y se dibuja directamente a resolución completa del lienzo cuando el zoom supera 1. Al volver al encuadre normal se recupera el factor de resolución elegido por el usuario. La ampliación conserva el detalle disponible en el archivo; el nivel de detalle depende de sus píxeles originales.
- Verificación: suite completa de 21 archivos y 357 pruebas aprobadas, con prueba de la entrada desde el reproductor y del uso de la misma textura a resolución completa. Se comprueban también selección, bloqueo, cámara, tamaño CSS, cancelación y desmontaje. La validación visual en WebView2 con vídeo real sigue siendo un paso de QA pendiente.
- Build de producción aprobado. El bundle inicial es de 940,83 kB y mantiene el aviso del presupuesto de 500 kB.


## Decisiones de fase 5e (panel gráfico de codificación)

- Implementación propia con botones HTML y conexiones SVG, sin dependencias adicionales ni un segundo contexto WebGL. Se integra en la pantalla principal junto al reproductor. Las etiquetas y nombres siguen siendo accesibles por teclado.
- Modos de uso y edición. En uso, los códigos marcan eventos con el tiempo actual del reproductor y las etiquetas se aplican con las reglas existentes. Un selector permite abrir y cerrar intervalos. El mismo código cierra un intervalo pendiente aunque después se cambie el selector de modo.
- Edición de disposición con arrastre, selección múltiple, cambio de tamaño, ajuste con flechas, tamaño con Shift y flechas, cuadrícula y cancelación con Escape o pérdida de foco. El desplazamiento se previsualiza y se guarda como una única operación de deshacer al soltar. El cambio de secuencia descarta el gesto que estaba en curso.
- `CodingPadService` conserva el aspecto en las opciones del elemento y la disposición en `options.padBounds`. X y ancho son fracciones del ancho del panel; Y y alto usan una altura lógica de 400 píxeles y permiten extender el área vertical con desplazamiento. Los proyectos anteriores reciben una cuadrícula al mostrarse y conservan sus datos hasta que se edita o se ordena explícitamente.
- Nombre, colores, forma, imagen local, atajo y contador editables. Los atajos reutilizan el detector de Tobby y se ignoran al escribir en formularios. Se rechazan asignaciones equivalentes ya ocupadas en el mismo panel. Los contadores se calculan a partir de los eventos y reaccionan a deshacer y rehacer.
- Los vínculos entre código y etiqueta se representan sobre el panel: inclusión continua y exclusión discontinua. Se conservan los controles existentes para crear o retirar vínculos. La colocación gráfica es independiente del orden de unión de secuencias; el inspector permite cambiar ese orden con Antes/Después.
- Textos estáticos y aspecto comparten el modelo existente. Las imágenes son referencias a archivos locales habilitados por Rust. Los elementos compartidos entre timelines conservan un aspecto y una disposición comunes; copiar un timeline crea elementos independientes y conserva su diseño.
- Pruebas de guardado, reapertura, deshacer/rehacer, clic con tiempo del vídeo, atajos, etiquetas pendientes, intervalos, movimiento, tamaño, cambio de secuencia durante un gesto, datos antiguos, textos y copia de vínculos. Suite completa: 22 archivos y 368 pruebas aprobadas. `cargo check --locked --offline -p app` aprobado.
- Se comprobó el arranque de Tauri y la creación de un proyecto temporal bajo el directorio de trabajo de la revisión. La ventana se deja abierta para las pruebas del usuario. El conjunto completo de anotaciones, canvas y paneles acoplables continúa en la fase 6; tracking y Surface siguen aplazados.
- Build de producción aprobado. Bundle inicial: 966,64 kB, con el aviso existente del presupuesto de 500 kB.


### Ampliación de la edición del panel 5e · 10 de noviembre de 2026

- Alineación de selecciones por izquierda, centro horizontal, derecha, arriba, centro vertical y abajo. Cada operación conserva los tamaños y se guarda en un único paso de deshacer.
- Duplicación desde la barra del panel o Ctrl/Cmd + D en modo de edición. Se crean identificadores nuevos, se conservan aspecto y disposición y se copian los vínculos cuyos dos extremos pertenecen a la selección. Las copias comienzan con contador cero y atajo vacío. Se mantienen fijos los elementos anteriores cuando su disposición todavía era automática.
- La selección del propio panel permite vincular un código con una etiqueta para incluirla o excluirla. Se validan los tipos seleccionados y se utiliza la lógica de codificación existente.
- Movimiento conjunto con flechas: al llegar a un borde se limita el desplazamiento del grupo entero, preservando la separación entre sus elementos. Shift + flechas redimensiona sin desplazar el borde izquierdo del objeto. Las operaciones idénticas a las ya guardadas no agregan entradas redundantes al historial.
- Deshacer la duplicación retira también los nuevos vínculos y limpia los identificadores de la selección que dejaron de existir. Rehacer y reabrir el proyecto conservan los identificadores y las relaciones guardadas.
- Verificación: 375 pruebas aprobadas en 22 archivos y build de producción aprobado. El aviso de tamaño del bundle inicial sigue visible: 971,98 kB frente al presupuesto de aviso de 500 kB. Las comprobaciones de esta ampliación se realizaron sobre el frontend; las herramientas de anotación sobre vídeo corresponden a la fase 6.


## Inicio de fase 6a: anotaciones persistentes

- Primer bloque: botones para insertar círculo, rectángulo y flecha en el centro del lienzo. Se pausa el vídeo al crear; cada dibujo comienza en el tiempo actual y dura inicialmente cinco segundos. El tamaño inicial es visible; sus posiciones usan el mismo sistema que el renderizado y el zoom.
- AnnotationEditorService guarda documentos propios en la base de anotaciones del proyecto, con identificadores nuevos, índice por secuencia y transacciones del workspace. Crear, mover y eliminar son operaciones de deshacer/rehacer. Un arrastre previsualiza sin escribir; soltar guarda un cambio y cancelar restaura la posición anterior.
- El controlador del reproductor crea y actualiza las tres formas, aplica su intervalo temporal y destruye los dibujos al cambiar de proyecto o secuencia. La selección del lienzo permite eliminarlos desde la barra. La reapertura conserva las opciones.
- Controladores básicos separados del registro general. El componente de reproducción se carga al abrir una secuencia mediante @defer; se conserva el presupuesto de bundle existente.
- Pendiente de fase 6: inspector de propiedades, edición de tamaño y puntos, creación con gestos, mano alzada, texto e imágenes, grupos y presets, integración completa con el organizador y paneles acoplables. Tracking y Surface siguen aplazados. Este bloque no completa la fase 6.
- QA pendiente: prueba visual con vídeo real y WebView2. Las pruebas automatizadas usan GPU simulada.

- Verificación del primer bloque: suite completa de 23 archivos y 380 pruebas aprobadas. Build de producción aprobado con 430,32 kB iniciales y 625,74 kB del reproductor cargados bajo demanda; sin avisos de presupuesto. Se comprobaron también cancelación y guardado único del arrastre con GPU simulada.


### Continuación de fase 6: inspector de dibujos

- Inspector propio dentro del reproductor para los tres dibujos del primer bloque. La selección se comparte con el lienzo y una lista permite elegir anotaciones fuera de su intervalo temporal. La edición de propiedades requiere una sola selección.
- Nombre, color, color de borde (formas), grosor relativo, escalas horizontal y vertical (porcentaje), inicio y fin (segundos). El grosor conserva la unidad de cada renderer; la escala cambia el tamaño sin modificar los puntos ni la posición del dibujo.
- Aplicar guarda todos los campos como una operación de deshacer/rehacer. Restablecer campos recupera los valores guardados sin escribir. Seleccionar otro dibujo, deshacer o cambiar de secuencia actualiza los campos. Las selecciones múltiples conservan la eliminación conjunta.
- Validación en el servicio: valores finitos, inicio no negativo, fin posterior al inicio tras redondear a milisegundos, grosor 0–20 y escalas 1–1000 %, colores hexadecimales de seis dígitos. Se rechazan documentos de otra secuencia o proyecto. Aplicar valores idénticos no crea historial. El intervalo se sincroniza en el documento y en las opciones del renderer.
- Se libera la suscripción a selección al desmontar y se limpia el controlador si falla WebGL. El inspector permanece en el componente de reproducción cargado bajo demanda.
- Continúan pendientes creación por gestos, edición de puntos, mano alzada, texto e imágenes, grupos y presets, integración completa con organizador y paneles acoplables; también QA visual con vídeo real. Tracking y Surface siguen aplazados.

- Verificación del inspector: 384 pruebas aprobadas en 23 archivos (incluye formulario real, persistencia, deshacer/rehacer, validaciones y aislamiento de secuencias). Build de producción aprobado: 433,40 kB iniciales, sin avisos de presupuesto; reproductor de 633,93 kB bajo demanda.


### Fase 6: creación mediante gestos y edición de puntos

- La barra alterna entre seleccionar/mover y dibujar círculo/elipse, rectángulo o flecha. Arrastrar define posición y dimensiones con previsualización sin escrituras; soltar guarda una anotación y un paso de historial. Un clic sin arrastre no crea documentos. La dirección del gesto define el sentido de la flecha.
- Escape, pérdida de foco y cancelación del puntero descartan la previsualización. Cambiar de herramienta cancela el gesto; cambiar de secuencia retira dibujos y modo activo. Espacio y botón central conservan el desplazamiento de cámara.
- Al seleccionar una flecha aparecen controles azules para cada punto. Arrastrarlos transforma el desplazamiento al espacio local del dibujo para respetar escala y rotación; solo soltar guarda. Cancelar restaura el punto. Los controles se retiran del raycasting y liberan geometría/material al cambiar de selección o cerrar el lienzo.
- El permiso de edición se respeta también al mover anotaciones. Las pruebas antiguas de edición se configuraron explícitamente como editables.
- QA con vídeo local de cámara táctica 1920x1080 a 25 fps en proyecto aislado bajo work/phase6-video-qa. Se encontró una regresión de capas: el vídeo usaba almacenamiento nulo y se ordenaba por encima de las anotaciones persistentes. Se corrigió su clasificación a db, correspondiente al medio del proyecto, y se añadió prueba del orden relativo.
- Verificación automatizada posterior a la corrección: 387 pruebas aprobadas en 23 archivos y build aprobado con 433,40 kB iniciales (reproductor bajo demanda de 637,63 kB).

- QA visual posterior: en WebView2 se reabrió el proyecto de prueba y se comprobó la flecha persistida encima del vídeo, selección con controles azules, arrastre de un extremo conservando el otro, creación de una elipse y rectángulos. Se verificó también el zoom con los dibujos. Se inició reproducción y se observó avance del reloj. La interacción terminó al detectarse uso del usuario y la ventana minimizada; no se hizo una prueba prolongada de reproducción ni medición de rendimiento.
- La prueba visual detectó además el origen del rectángulo: su geometría ocupa 0..1 y ancla en la esquina. Se corrigió el gesto para situar la esquina en los mínimos X/Y, mientras círculo y flecha conservan su centro. Tras esta corrección pasaron las 37 pruebas del archivo de renderizado (incluye nueva regresión de arrastre inverso) y el build final con 433,40 kB iniciales, sin avisos. La suite completa previa a este último ajuste pasó 387 pruebas.
- La fase 6 continúa: mano alzada, texto e imágenes, inserción/eliminación de puntos, grupos/presets, integración completa con organizador y paneles acoplables. El bloque actual permite mover los puntos existentes de flechas; el inspector mantiene el tamaño de círculos y rectángulos mediante escalas. Tracking y Surface permanecen aplazados.

### Verificación hasta la fase 6 · 10 de noviembre de 2026

- Frontend: tipos de app y tests sin errores, 23 archivos y 391 pruebas aprobadas, build de producción aprobado (433,40 kB iniciales; reproductor de 641,29 kB bajo demanda). Rust: `cargo test --workspace` con 79 pruebas aprobadas y sin avisos.
- `AnnotationEditorService` ya tenía grupos, desagrupar, insertar/quitar puntos y creación de mano alzada, texto e imagen, todavía sin interfaz ni pruebas. Se agregaron pruebas. Se corrigió insertar un punto desde el último: duplicaba el extremo y ahora divide el tramo anterior.
- El lienzo del reproductor todavía dibuja solo círculos, rectángulos y flechas; mano alzada, texto, imagen y grupos quedan pendientes de conectar.

### Prueba en la app real (WebView2) · 10 de noviembre de 2026

- Proyecto temporal con un video táctico 1920×1080 a 25 fps. Funcionan: crear y reabrir proyectos, importar video, reproducir, pausar, ±5 s, avance por frame, zoom con rueda, doble clic para encuadrar, panel de codificación (códigos, etiquetas, eventos con tiempo previo de 10 s), dibujar círculo/rectángulo/flecha, mover dibujos y puntos, inspector, visibilidad por intervalo, deshacer/rehacer con botones y persistencia al reabrir.
- Corregido: el recuadro del video perdía la proporción 16:9 (con `max-height` el navegador ignoraba `aspect-ratio`, y maximizado quedaba en 3,2). Los dibujos, guardados en unidades del lienzo, se corrían respecto del video al redimensionar. Ahora el recuadro siempre es 16:9; se comprobó que los dibujos quedan sobre el mismo lugar del video al cambiar el tamaño de la ventana. Los dibujos creados antes con otra proporción aparecen corridos.
- Corregido: Ctrl+Z y Ctrl+Shift+Z estaban definidos pero no conectados; ahora deshacen y rehacen fuera de los campos de texto (dentro, sigue el deshacer del navegador).
- Corregido: en el reproductor, alejar con la rueda bajaba hasta 0,025 y dejaba el video chico y corrido hacia el cursor. Ahora se detiene en el video entero y vuelve a centrarlo. Las vistas sin límite (pizarras, 3D) siguen como antes.
- Nuevo: con zoom, arrastrar el video con el botón izquierdo desplaza la vista (en modo selección y fuera de los dibujos); un clic sin arrastre sigue alternando play/pausa.
- Pendiente de decidir: sin inicio de sesión, los almacenamientos por usuario (ajustes de la app, reproducción, codificación, proyectos abiertos) quedan inactivos y no guardan nada; la consola avisa "inactive user-scoped storage 'workspaces'". Es el comportamiento heredado (hay un test que lo exige).
- Detalles menores observados: el doble clic sobre el video también alterna play/pausa dos veces (avanza un frame); el rectángulo nuevo tiene relleno negro opaco; el diálogo de archivos tarda unos segundos en abrir la primera vez y su título sale en inglés ("New workspace", "Open workspace").
- Verificación: 393 pruebas aprobadas en 23 archivos y build de producción aprobado.


## Fase 6 completa · 10 de noviembre de 2026

- **Perfil local**: sin sesión iniciada, las preferencias por usuario se guardan en el perfil `local` de este equipo (decidido con el usuario). Al iniciar sesión se usan las del usuario y al salir se vuelve al perfil local sin pisar ninguna. `LocalStorageService.ready$` avisa cuándo ya se pueden leer y escribir.
- **Herramientas**: flecha, línea, círculo/elipse, rectángulo, polígono (clic por vértice; doble clic, Enter o "Terminar" lo cierran; Escape cancela), mano alzada, texto, imagen (se elige el archivo al tomar la herramienta), anillo, halo, radar, forma 3D, lupa y arrastrador. Las de un clic (texto, imagen, marcadores, lupa) también aceptan arrastrar para dar tamaño. El lienzo del reproductor usa el registro completo de renderers y arma la jerarquía de grupos (padres antes que hijos).
- **Edición**: mover arrastrando (un hijo mueve su grupo; los bloqueados no se mueven), puntos de líneas y polígonos con controles azules o desde el inspector (agregar/quitar), eliminar con hijos, duplicar, copiar y pegar en el tiempo actual (también en otra secuencia), agrupar y desagrupar. Atajos sobre el lienzo: Supr, Ctrl+C, Ctrl+V, Ctrl+D, Enter y Escape. Todo deshace y rehace.
- **Inspector**: campos según el tipo (color, borde/contorno/relleno/aro/sombra, grosor, texto y tamaño de letra, imagen), escalas, tiempos, chroma key por dibujo y bloqueo. Los colores `rgba` se muestran como hexadecimal y conservan su transparencia al editarse.
- **Lista de dibujos** (integración con el organizador): árbol con grupos plegables, lo de más arriba primero; elegir (Ctrl/Shift suma), renombrar con doble clic, ir al momento, mostrar/ocultar, bloquear y cambiar el orden.
- **Visualizaciones/presets** (`VisualizationService`): catálogo de herramientas por grupo y presets propios guardados desde la selección (con hijos), con favoritos, marca de presentación, grupos propios, renombrar y quitar. Insertar arma ids nuevos, empieza en el tiempo actual y es un solo paso de deshacer. Se guardan en el perfil, sin ids ni tiempos absolutos.
- **Opciones del lienzo** (`CanvasService`): punto de anclaje del dibujo seleccionado, descripción del clip (título, notas y etiquetas con sus ajustes), nombre del evento codificado que suena, aceleración por hardware (sin ella se usa el `<video>` directo, al abrir otra secuencia) y unidades de distancia y velocidad.
- **Chroma key**: los colores a recortar se eligen con un clic sobre el video (color dominante de la zona), con parecido y borde ajustables; se guardan en el timeline (`medias[0].chromaKey.colors`) con deshacer.
- **Presentación** (`ShowcaseService`): el reproductor a pantalla completa con los presets marcados para presentar. Opciones: reproducir al entrar, botones grandes (táctil) y borrar al salir lo dibujado durante la presentación.
- **Paneles acoplables** (`FlexibleLayoutService` y `app-flexible-layout`, propios: no se usa `@metrica-sports/golden-layout`): columnas con ancho ajustable (arrastrando el separador o con flechas), paneles plegables que se mueven arrastrando el título o con botones, hasta 4 columnas, y "Restablecer paneles". Disposición inicial: reproductor, codificación y eventos a la izquierda; dibujos, propiedades, presets y opciones a la derecha. Se guarda en el perfil.
- Pendiente con el tracking: estelas, fuera de juego, tamaño de equipo y Surface (sus renderers existen pero no hay datos); seguir jugadores con los marcadores.

### Verificación final de la fase 6 · 10 de noviembre de 2026

- Suite completa: 24 archivos y 417 pruebas aprobadas. Build de producción aprobado: 455,66 kB iniciales sin avisos de presupuesto (los paneles de dibujos, propiedades, presets y opciones se cargan en diferido).
- Probado en la app real (WebView2, video táctico 1920×1080): polígono por clics, mano alzada, texto, anillo, halo, radar, forma 3D, lupa y arrastrador; inspector por tipo; lista con grupos; arrastrar un hijo mueve el grupo; presets (guardar, favorito, presentación, insertar); copiar y pegar; chroma key eligiendo el color con un clic; punto de anclaje; descripción del clip; presentación a pantalla completa; paneles (mover, arrastrar el título, ancho, restablecer, guardado en el perfil).
- Corregido durante la prueba: el shader del halo no compilaba (uniforms sin declarar; ahora se declaran solos según su tipo); la lupa, el arrastrador y el chroma key leían el video sin decodificar sRGB (three solo lo hace en sus materiales con `DECODE_VIDEO_TEXTURE`); el recorte del chroma key también tapaba dibujos no marcados (ahora va justo después de lo marcado); el grupo nuevo toma el orden de su dibujo más alto; la presentación usa la pantalla completa de la ventana (permiso `core:window:allow-set-fullscreen`) y el video entra entero en 16:9; "mover abajo" de los paneles saltaba dos lugares.
- Sin probar en la app: el dibujo de imagen con un archivo real (cubierto por pruebas automáticas y por el renderer de sprites de la 5c-3).
- Detalles menores pendientes: con herramientas de un clic, el doble clic crea dos dibujos; el radar por defecto es chico y tenue; el rectángulo nace con relleno negro opaco; los títulos de los diálogos de archivos salen en inglés.

## Catálogo de visualizaciones incluidas · 11 de noviembre de 2026

- En la fase 6 se había portado solo la gestión de presets (propios, favoritos, grupos, presentación) y no el catálogo de visualizaciones armadas. Se agregó ahora, con diseño propio: 70 visualizaciones en 9 categorías (Jugador, Dibujos, Anillos, Focos, IDs, Textos, Imágenes, Tácticas, Pizarra y radar), varias en más de una categoría (75 entradas). Definición en `core/services/visualization-catalog.ts`; las posiciones se arman alrededor de (0; 0) y al insertar se llevan al centro del lienzo o al punto donde se suelta.
- Las que necesitan tracking o calibración ya están creadas y marcadas "tracking": rastro, trayectoria, distancia, velocidad, unión, fuera de juego, tamaño de equipo, superficie, radares con jugadores y texto 3D. Las tácticas (tercios, carriles, medios espacios, zona 14) se dibujan por ahora sobre el video.
- Recursos propios en `frontend/public/visualizations/` (dos camisetas y una cancha en SVG, dibujadas desde cero). Las imágenes incluidas se piden como `app:visualizations/...` y se sirven con la app.
- Panel "Visualizaciones": categorías, Favoritos, Presentación, Mis presets y grupos propios; buscador sin tildes ni mayúsculas; tarjetas con miniatura (se dibujan en un lienzo oculto, encuadradas sobre su contenido); clic para insertar en el centro y arrastrar al video para soltar en un punto. En un panel angosto las categorías pasan arriba.
- Animaciones generales nuevas en el renderer base: `scale` (crecer/achicar) y `rotation-z` (giro continuo en vueltas).
- Mano alzada como la de referencia: al soltar se simplifica el temblor (tolerancia 0,01), nace con flecha, se edita punto por punto y tiene un brillo que la recorre (también con el video en pausa).
- Corregido al revisar las miniaturas: las fábricas ponen la posición por defecto en (0,5; 0,5) y el catálogo la normaliza a (0; 0); contornos de texto en escala de la letra; unidades repetidas en distancia y velocidad; barras de cruz y tilde giradas desde su centro; líneas del radar blancas; filas de tarjetas que se aplastaban.
- Verificación: 420 pruebas aprobadas (incluye validar e insertar cada visualización del catálogo) y build de 456 kB iniciales sin avisos. Revisadas en la app las miniaturas de las 9 categorías, insertar con clic y soltar sobre el video.
- Zoom: la cámara 2D acepta límites (`RenderEngine.setCamera2dBounds`); el reproductor los fija en el rectángulo del video, así que con zoom no se puede desplazar fuera de él ni ampliar mostrando el fondo negro. Se actualizan al cambiar de secuencia, de video o de tamaño. Sin zoom se ve el lienzo entero.

### Revisión del catálogo y su uso en video · 11 de noviembre de 2026

- Se revisó el panel de la instalación de Metrica Nexus como referencia funcional: la tarjeta se selecciona, la acción de añadir es separada, la búsqueda filtra el grupo elegido y las visualizaciones repetidas se muestran una sola vez. Tobby conserva sus propios estilos, nombres, SVG y presets.
- El panel de Tobby ahora pone la búsqueda sobre las categorías y tarjetas, muestra la lista lateral aun en columnas medianas, indica la selección y presenta descripción y acciones en un área aparte. Carga miniaturas en lotes al desplazar la lista para evitar dibujar las 70 a la vez.
- Los presets propios, incluidos los grupos, se trasladan al centro del video o al punto donde se sueltan. Antes el punto de soltado se ignoraba para los presets propios. La inserción desde el panel también registra los dibujos creados durante una presentación.
- Las visualizaciones que requieren tracking muestran «Próximamente» y no se pueden insertar ni añadir a la presentación hasta que exista la fuente de datos. La validación también se hace en `VisualizationService.insertPreset`.

## Fase 7: exportación de video · verificación en curso

- El panel «Exportar» permite elegir secuencias, capas, códec, calidad, audio y carpeta; muestra el plan de archivos y el progreso de los trabajos. El reproductor ofrece «Convertir video» si no puede abrir un archivo. Rust ejecuta FFmpeg y FFprobe para exportar, convertir y generar miniaturas.
- Se impide reemplazar un archivo de salida existente. Si falla la lectura de un cuadro durante una exportación con dibujos, se informa el error y se cancela el proceso en vez de codificar un cuadro obsoleto.
- Pasaron 11 pruebas dirigidas de Angular (panel y servicios), repetidas tras las últimas correcciones. Se importó y reprodujo en WebView2 un clip real de 2 segundos, 640 × 360 a 25 fps. La canalización de FFmpeg produjo directamente un MP4 H.264 de 2 segundos con esas dimensiones y frecuencia.
- La compilación final de Angular pasó: 456,61 kB de carga inicial sin aviso de presupuesto.
- Las seis pruebas Rust de `services::export::tests`, incluida `exporta_videos_reales`, pasaron cuando el usuario las ejecutó tras liberar el bloqueo de Cargo. La exportación completa desde la ventana de Tobby queda aplazada por decisión del usuario. El archivo creado con FFmpeg por separado no valida la integración de la app.

## Inicio de fase 8 · 11 de noviembre de 2026

- Menú nativo propio de Tobby para crear y abrir proyectos, añadir video, deshacer, rehacer y ver novedades. Las acciones usan los servicios existentes y los atajos de deshacer/rehacer siguen en el detector de Tobby. Se añadió una sección de novedades con funciones realmente presentes en la aplicación; no se incorporó contenido promocional de Metrica.
- En el código de referencia, captura y chroma key dependen de `@metrica-sports/metrica-media`; comunicación depende de `@metrica-sports/metrica-comm`; el cálculo de colores usa `colorgram` e `image-js`. Tobby no incorpora esas librerías. Angular, RxJS y Three.js ya forman parte del proyecto.
- La fase 8 sigue abierta: prueba con cámara real, conexión de la señal al reloj de codificación, revisión de chroma key, módulos y perfil de usuario. Las funciones que necesiten hardware deben exponer su disponibilidad real; no deben simular una captura.
- Primer bloque de captura local: `CaptureService` consulta las cámaras con `MediaDevices`, abre una sola fuente a la vez y detiene sus pistas al cambiar, cancelar o cerrar el panel. El panel «Cámara» muestra la vista previa y el error real del dispositivo. Pasaron dos pruebas dirigidas (cambio de fuente y cancelación tardía).
- Grabación local: `MediaRecorder` entrega bloques WebM a Rust; `Recordings` los escribe incrementalmente en un archivo nuevo y puede borrar una grabación parcial. Pasaron dos pruebas Rust (bloques, prohibición de reemplazo y cancelación) y una prueba Angular que confirma que el último bloque se escribe antes de cerrar el archivo. Compilación Angular aprobada: 470,95 kB iniciales. Pendiente de verificar con una cámara real y de probar el flujo completo de grabación en la ventana.
- Comunicación local: servidor WebSocket en Rust (`tokio-tungstenite`) que se inicia y detiene desde «Compartir en vivo». Se vincula con un código aleatorio de 12 caracteres hexadecimales y una única oportunidad por conexión. Envía eventos de codificación en solo lectura a clientes emparejados; el video permanece en el anfitrión. El servidor limita la espera de conexión y el tamaño de mensajes. Pasaron una prueba Rust de emparejamiento rechazado/correcto y entrega de eventos, y una prueba Angular que impide compartir cuando la sala está cerrada. Falta un cliente propio de Tobby, probar la red entre dos dispositivos y definir seguridad para acceso fuera de una red local de confianza.
- El análisis manual de un partido en vivo todavía no funciona de extremo a extremo: la cámara se ve y puede grabarse por separado, pero esa señal aún no alimenta el reproductor de codificación ni la línea de tiempo. El tracking automático sigue aplazado.
- Verificación tras conectar la sala local con `CodingService`: 25 pruebas dirigidas de codificación y panel aprobadas; suite Angular completa de 29 archivos y 438 pruebas aprobadas. Suite Rust de la app: 34 pruebas aprobadas. El último build Angular pasó con 472,58 kB iniciales, sin aviso de presupuesto.
