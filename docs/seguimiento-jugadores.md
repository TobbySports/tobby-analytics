# Seguimiento automático de jugadores · estado al 28 de noviembre de 2026

Sigue a todos los jugadores de un tramo de video, sin clics, como el ATD de Metrica. El diseño sale del estudio `estudio-seguimiento-jugadores-metrica-2026-11-28.md`, y todo se apoya en técnicas públicas.

## Cómo funciona

1. **Tramo:** el clip pedido ±10 s de margen, leído con el FFmpeg de Tobby a **12,5 cuadros por segundo**. El resultado se rellena a 25.
2. **Detector:** YOLOX-Nano v6 propio (jugador / árbitro) con ONNX Runtime.
   - **Mosaico automático:** una pasada por cuadro y, una vez por segundo, una comprobación con el mosaico 3×2. Si la pasada simple encontró menos del 92 % de lo que encuentra el mosaico, se usa el mosaico durante ese segundo.
   - **Tarjeta gráfica (DirectML):** solo se usa si sobre el primer cuadro da las mismas cajas que la CPU. Si no, se usa la CPU.
3. **Movimiento de cámara:** esquinas Shi-Tomasi, flujo óptico Lucas–Kanade piramidal y similitud por RANSAC. Está hecho en Rust, sin OpenCV.
4. **Cortes de plano:** diferencia HSV del cuadro reducido a 135 px de alto.
5. **Firma de color** de cada jugador:
   - histograma del torso, 16 tonos × 4 saturaciones;
   - se quita el césped estimando su color en cada cuadro;
   - los píxeles muy oscuros no tienen tono.
6. **Seguimiento en línea:**
   - Kalman con la cámara compensada;
   - tres pasadas de asociación con el algoritmo húngaro: confirmados × detecciones seguras por movimiento × apariencia, recién perdidos × detecciones dudosas por IoU, y tentativos × detecciones seguras restantes.
7. **Etapa offline:**
   - une fragmentos del mismo jugador hasta 10 s después (sin cruzar cortes);
   - quita los tracks de menos de 1 s, rellena huecos de hasta 1 s y suaviza, todo con la cámara compensada;
   - **equipos por toma:** k-medoides k = 2 con la mejor pareja, distancia de Hellinger, y «otro» para porteros y personal;
   - marca «revisar» en las uniones dudosas.

## Archivos

| Qué | Dónde |
|---|---|
| Algoritmo (sin dependencias de la app) | `crates/tracking-engine/src/player_tracking/` |
| Detector con ONNX Runtime | `.../player_tracking/detector.rs` |
| Cámara y cortes (sin OpenCV) | `.../player_tracking/camera.rs` |
| Tramo cuadro a cuadro | `.../player_tracking/segment.rs` |
| Lectura con FFmpeg | `.../player_tracking/video.rs` |
| Ejemplos (comparar y medir) | `crates/tracking-engine/examples/procesar_tramo.rs`, `seguir_tramo.rs` |
| Comandos de la app | `desktop/src-tauri/src/services/tracking/automated_tracking.rs` |
| Prototipo y herramienta de revisión | `Pruebas detectores Tobby\seguimiento\` (fuera del repo) |

**Comandos de Tauri:**
- `player_tracking_start({ request: { id, videoPath, startMs, endMs, marginMs?, fps?, outputPath } })` corre en segundo plano y avisa por el evento `player-tracking` con `{ id, status: running|finished|canceled|error, progress, message, outputPath }`.
- `player_tracking_cancel({ id })` cancela un seguimiento en curso.

El JSON de salida (`PlayerTrackingFile`) lleva el `TrackSet`:
- tracks numerados 1..N;
- rol `team0`/`team1`/`referee`/`other`;
- cajas por cuadro del tramo, en píxeles;
- cuadros interpolados y cuadros a revisar;

junto con el dispositivo usado y por qué se descartó la GPU, si fue así.

**Archivos que necesita en ejecución:** se buscan en la variable de entorno, al lado del ejecutable o en `desktop/src-tauri/binaries/`, que está en `.gitignore`:
- `onnxruntime.dll` (y `DirectML.dll`), que se puede indicar con `ORT_DYLIB_PATH`;
- `yolox_nano_futbol_v6.onnx`, que se puede indicar con `TOBBY_PLAYER_MODEL`.

En desarrollo se copiaron del entorno de Python de las pruebas (ONNX Runtime 1.24.4 con DirectML).

## Medido (laptop Ryzen 3500U + Vega 8, 30 s de cámara táctica, Fenerbahçe–Slavia)

| Versión | Tiempo del tramo | Por cuadro |
|---|---:|---:|
| Prototipo Python original (25 fps, mosaico siempre) | ~430 s | — |
| Python 12,5 fps + mosaico automático | 82 s | 219 ms |
| Rust, CPU | 74 s | 198 ms (detector 147, cámara 44) |
| Rust, GPU validada | **54 s** | 144 ms (detector 107, cámara 31) |

- **Calidad** contra la verdad a ojo de equipos del plano abierto: Rust 21 de 23 y Python 22 de 23. La diferencia es un jugador lejano.
- **GPU y CPU** dan exactamente el mismo resultado.
- **En TV** el mosaico se usa en ~10 % de los cuadros, contra ~50 % en táctica, así que es bastante más rápido.

## En la app (como Metrica)

- **Línea de tiempo, franja amarilla «Tracking de clip completo»:** su menú tiene «Procesar el clip completo», «Cancelar», «Mostrar Indicación de Tracking de Jugadores» y «Borrar tracking de jugadores».
  - Mientras procesa, la franja muestra el porcentaje y se va llenando.
  - Al terminar queda activa y su mensaje emergente resume el resultado: jugadores, equipos, segundos y dispositivo.
  - Si falla, muestra ⚠ y el error.
- **Menú ≡ del video, «Mostrar Indicación de Tracking de Jugadores»:** dibuja un recuadro por jugador, del color de su equipo, con su número.
  - Se mueve con el zoom y el desplazamiento del video.
  - Se sincroniza con el cuadro que se ve.
  - Interpola entre los cuadros analizados.
- **Resultado guardado:** queda en `<carpeta del proyecto>/tracking/<media>.jugadores.json` y se carga solo al abrir la secuencia. Si falla, el error queda en `….jugadores.json.error.txt`.
- **Si la ventana se recarga:** el proceso sigue en Rust y el frontend lo retoma con `player_tracking_status`.
- **Código:**
  - `frontend/src/app/core/services/automated-tracking-data.service.ts`;
  - `core/services/rendering/tracking/player-tracks.overlay.ts`;
  - cambios mínimos en `playback-canvas.controller.ts`, `playback-panel.component.ts`, `timeline-panel.component.ts` y `core/components/timeline/timeline.component.ts`, que ahora acepta franjas con progreso.
- **Probado en la app:** «Recording 6» de Prueba Beta, PSG–Barcelona en cámara táctica, 23 s más ±10 s de margen. Dio 28 jugadores, con las cajas alineadas y siguiendo a los jugadores al reproducir.

## Pendiente

- **Corrección dentro de la app:** partir, unir, rol y borrar, como la página del prototipo.
- **Colores reales por equipo:** la paleta según la camiseta. Hoy son fijos: rojo, celeste, amarillo y gris.
- **Instalador:** incluir `onnxruntime.dll`, `DirectML.dll` y el modelo como recursos de Tauri.
- **Licencia del detector:** v6 parte de datos de Roboflow que no sirven para un producto comercial. Hay que reentrenarlo con datos propios o con licencia antes de vender.
- **Medir identidades** (IDF1, cambios de identidad) con clips anotados en Label Studio.
- **Unir a los jugadores entre cortes de plano** (dorsal o re-identificación).
- **Metros, velocidad y filtro de fuera de cancha** cuando esté la calibración.

## Velocidad (28 de noviembre, segunda pasada)

- **Por qué era lento:** en cámaras tácticas abiertas, como el PSG–Barcelona (720p, jugadores diminutos), una sola pasada perdía más del 8 % y el modo automático usaba el mosaico 3×2 (6 pasadas) en todos los cuadros. Además, el detector y el movimiento de cámara corrían uno detrás del otro, y la máquina estaba ocupada con otros procesos (el servidor de desarrollo, compilaciones, el reproductor).
- **Mosaico por niveles:** cada 2 s se compara con el 3×2 y se elige el nivel más barato que encuentre ≥92 %: 1 pasada, 2×1, la franja de arriba más el cuadro entero (4 pasadas) o 3×2. Medido sobre lo que encuentra el 3×2:
  - PSG: 68 / 89 / 96 % con 1 / 2 / 4 pasadas;
  - Fenerbahçe y Bayern: 98–99,6 % ya con 2×1.
- **Detector (tarjeta gráfica) y cámara (CPU) en paralelo:** la cámara tapa a los jugadores con las cajas del cuadro anterior.
- **Resultados:**

  | Prueba | Antes | Ahora |
  |---|---|---|
  | Fenerbahçe 30 s, aparte | 54 s | 28 s |
  | PSG, tramo de 43 s, aparte | ~98 s | 70 s |
  | PSG, el mismo tramo en la app | ~6 min | 77 s |

  Equipos de Fenerbahçe contra la verdad: siguen en 21 de 23.
- **Calidad frente al modo anterior** (mosaico 3×2 siempre, mismo tramo de 30 s), con `comparar_trackset.py`:
  - el cambio de la cámara en paralelo da un resultado idéntico al anterior;
  - el mosaico por niveles partía jugadores en el PSG (IDF1 77 %, 31 números en vez de 25). La causa: en el nivel «franja de arriba + cuadro entero», las dos pasadas veían al mismo jugador con cajas algo distintas que la NMS (IoU 0,45) no unía; los pares duplicados subían del 2 % al 10 %;
  - arreglo en `detect_level`: una caja del cuadro entero que cae en más del 60 % dentro de una de los recortes se descarta (queda la del recorte). Duplicados de vuelta al 2,5 %;
  - con el arreglo: PSG IDF1 88,5 % (25 números), Fenerbahçe 88 %, Bayern 95 %; entre 94 % y 97 % de las cajas del modo anterior. Equipos de Fenerbahçe contra la verdad: 20 de 23 (antes 21).
- **Probado y descartado:**
  - lote de 6 recortes en una llamada: modelo con lote variable, resultado idéntico, pero solo pasa de 73 a 62 ms en GPU y es peor en CPU;
  - limitar los hilos de ONNX Runtime: sin efecto.
- **«Borrar» y «Volver a procesar» ahora piden confirmación:** el menú puede abrirse pegado al borde inferior, y un clic en «Borrar» borraba sin preguntar.

## Dibujos que siguen a jugadores y tracking por tramo (29 de noviembre de 2026)

Como en Metrica (`object-tracking.class.ts`, `track-position.controller.ts`):

- **Anclar:** se elige un dibujo y se marca «Tracking de Jugadores» en su configuración. Aparecen las cajas de los jugadores; un clic sobre una caja agrega a ese jugador (los anclados se ven en blanco). Un clic sobre el último lo quita. También se puede con «Añadir Jugador…» en el panel, donde cada jugador anclado tiene su lista «Anclar a» y el menú «Eliminar Jugador» / «Renombrar Jugador».
- **Dibujos de un punto** (anillo, halo, radar, forma 3D, forma plana, círculo, lupa, texto, imagen): van a los pies del jugador. La posición del dibujo pasa a ser un desplazamiento (al anclar el primero se pone en cero) y el «anclaje de tracking» lo corre en anchos y altos de la caja. Con varios jugadores se dibuja una copia por jugador (`expandTrackCopies`). Si en un cuadro no se ve al jugador, el dibujo se esconde.
- **Línea y polígono:** con dos o más jugadores pasan por sus pies en el orden en que se agregaron; volver a tocar al primero cierra el polígono.
- **Texto:** `%name%` muestra el nombre o dorsal del jugador al que sigue (o «Jugador N»).
- **Tracking por tramo:** «Procesar tramo aquí (±10 s)» en el menú de la franja de tracking o con clic derecho sobre el video. Procesa 10 s antes y 10 s después del momento actual (sin margen extra). El resultado se suma al del video (`player-tracking-merge.ts`): reemplaza esos cuadros, conserva el resto y un jugador que cruza el borde del tramo conserva su número, rol y nombre. Se puede deshacer como una corrección.
- **Pendiente:** rastro y trayectoria futura de un jugador, velocidad y distancias en los textos (necesitan la calibración de la cancha: con la cámara moviéndose, las posiciones en la imagen no sirven para dibujar un recorrido).

## Jugadores tapados por compañeros (29 de noviembre de 2026)

- **Diagnóstico** (clip PSG 2440,46 s + 23 s): el jugador que se perdía de 10,4 a 16,24 s no era culpa del detector. Durante los 72 cuadros del cruce había 2 o más detecciones donde estaban los compañeros (con NMS 0,45; subirlo a 0,7 no cambia nada). Se perdía en el **seguimiento**: tres compañeros del mismo equipo pegados, uno se queda sin caja más de 1 s (el límite de relleno), la unión offline lo junta al reaparecer pero el hueco queda vacío.
- **Relleno siguiendo a quien lo tapa** (`offline::bridge_occlusions`, después de limpiar): en un hueco de hasta `link_seconds`, por cada cuadro se elige con Viterbi la cadena de jugadores que mejor sigue la recta entre donde se perdió y donde reapareció (a menos de 1 altura de cuerpo en los extremos y de 1,5 en el medio; cambiar de compañero cuesta 0,6 alturas más su distancia). La caja va sobre ese jugador, con el desplazamiento de los extremos que se desvanece; si en algún cuadro no hay nadie, no se rellena. Los cuadros agregados quedan como interpolados.
- **Resultado** (con las mismas detecciones):

  | Clip | Huecos | Segundos sin caja | Rellenadas sobre una detección |
  |---|---|---|---|
  | Cruce PSG 23 s | 12 → 5 | 66 → 32 | 72 % |
  | PSG 30 s | 9 → 4 | 41 → 20 | 80 % |
  | Bayern 30 s | 6 → 5 | 19 → 18 | 47 % (19 cajas) |
  | Fenerbahçe 30 s | 7 → 6 | 28 → 26 | 95 % |

  Ninguna caja rellenada queda a más de 0,9 alturas de una detección. Números y equipos no cambian (el relleno va después).
- **Para comparar:** `TOBBY_SIN_PUENTE=1` lo apaga; `TOBBY_NMS_IOU` cambia el umbral de duplicados del detector.
- **Límite:** mientras están juntos, la caja marca al grupo, no a la persona exacta.

## Huecos, saltos, tramos y medida real (29 de noviembre de 2026, tarde)

- **Huecos sin compañero:** el relleno (`bridge_occlusions`) tiene ahora un estado «nadie»: un jugador solo que el detector no vio (árbitros, sobre todo) avanza en línea recta en la cancha, con la cámara compensada, hasta `BRIDGE_ALONE_SECONDS` (2,5 s) seguidos; se suavizan los saltos al entrar o salir de un compañero. Con las mismas detecciones:

  | Clip | Huecos | Segundos sin caja |
  |---|---|---|
  | Cruce PSG 23 s | 12 → 3 | 66 → 21 |
  | PSG 30 s | 9 → 3 | 41 → 19 |
  | Bayern 30 s | 6 → 3 | 19 → 13 |
  | Fenerbahçe 30 s | 7 → 4 | 28 → 23 |

  Los que quedan son sobre todo salidas por el borde de la imagen. Equipos de Fenerbahçe sin cambio (20/23).
- **Posibles cambios de persona** (`suspicious_jumps`): en las detecciones crudas (antes del suavizado, que reparte el salto), un paso de más de `JUMP_HEIGHTS` (1,2 alturas de cuerpo por cuadro, cámara compensada) se marca «revisar». Con 0,8 daba un falso aviso en Fenerbahçe (un jugador corriendo con paneo); con 1,2 ninguno en los cuatro clips. El salto de 84 px (≈2,6 alturas) que se vio venía de la suma de un tramo.
- **Tramo de ±10 s** (`player-tracking-merge.ts`): se procesa con `SegmentOverlapMs` (2 s) de solape. Donde el resultado anterior ya existe, el tramo **no reemplaza**: cada jugador del tramo se empareja con el que más coincide (IoU media ≥ 0,5 en los cuadros compartidos) y solo completa los cuadros que le faltaban; sin pareja es nuevo, salvo que ya esté en otro jugador. Volver a seguir una zona puede decidir distinto en un cruce (3 de 26 jugadores en la prueba) y reemplazar los partía. En el PSG: antes 25 → 31 jugadores y 15/21 conservaban su número; ahora 25 → 25 y 21/21, con 161 cajas nuevas.
- **Medida real:** `Pruebas detectores Tobby/seguimiento/preparar_identidades.py` arma tareas de Label Studio (seguimiento en video, precargadas con el resultado) y `evaluar_identidad.py` da IDF1, cambios de persona y personas partidas contra la anotación corregida. Clips listos en `seguimiento/identidades` (PSG 23 s, Fenerbahçe 30 s) con su `LEEME.md`. Probado contra sí mismo: 99,9 %. Falta anotar.
- **Red de apariencia (OSNet, probada y descartada):** modelo `osnet-onnx-float.zip` de Qualcomm AI Hub (OSNet x1_0, Market-1501, pesos MIT de Torchreid; Market-1501 es para investigación), guardado en `Pruebas detectores Tobby/modelos-reid`. Prueba `seguimiento/probar_apariencia.py`: AUC para distinguir a la misma persona (≥ 3 s después) de un compañero del mismo equipo. Fenerbahçe (4619/14 299 pares) 0,46 contra 0,53 del color; Bayern 0,60 contra 0,44; PSG 0,87 con solo 12 pares distintos. Entrenado con peatones de cámaras de vigilancia, no distingue a jugadores de 30–70 px con la misma camiseta. Para esto haría falta un modelo de re-identificación entrenado con fútbol (p. ej. SoccerNet ReID) o con nuestros clips.

## Tracking de Jugadores elegidos con clics (29 de noviembre de 2026, noche)

El segundo tracking de Metrica (ver `estudio-tracking-jugadores-asistido-metrica-2026-11-29.md`):
se eligen jugadores con clics y se siguen desde el cuadro actual hasta perderlos.

**Cómo se usa**
1. Elegir un dibujo con «Tracking de Jugadores» marcado (sin reproducir).
2. Clic sobre la caja de un jugador: se agrega al dibujo. Clic donde no hay caja ni dibujo: se
   crea un jugador nuevo ahí (`player_follow_snap` detecta en un recorte alrededor del clic; si
   no encuentra a nadie, pone una caja chica con los pies en el clic). Funciona aunque el video no
   tenga tracking de clip completo: se crea un resultado vacío.
3. Franja naranja de la línea de tiempo (o menú del video) → «Iniciar Tracking Automático de
   Jugadores». Sigue en segundo plano; la franja muestra el avance. Cualquier clic, tecla o
   rueda lo detiene (lo seguido hasta ahí se guarda).
4. Al terminar: lo seguido reemplaza ese tramo de cada jugador en `*.jugadores.json` (con
   deshacer), los huecos de hasta 1,5 s mientras dudaba se rellenan en línea recta, el dibujo se
   alarga hasta donde llegó y el video salta al primer cuadro donde se perdió o dudó de alguien.
   La barra de estado dice a quién y por qué.
5. Corregir: clic derecho sobre el video → «Mover jugador aquí» → jugador. Y volver a iniciar.

**Motor** (`crates/tracking-engine/src/player_tracking/follow.rs`): por jugador y cuadro, Kalman +
movimiento de cámara, detector solo en un recorte de 4 alturas alrededor de la predicción, la
detección con menor distancia de pies + diferencia de camiseta. Se detiene si no lo encuentra en
3 cuadros («perdido») o si duda 3 cuadros seguidos («duda»: otra persona casi igual de buena,
un compañero pegado a la misma distancia, una caja que abarca a dos o un compañero encima).
Mientras duda no guarda cajas. Cruce PSG: el jugador 2 cruza al rival bien y se detiene en el
montón a los 9,6 s; con 3 jugadores, ≈ 160–200 ms por cuadro (0,5× tiempo real).

**Archivos**: `desktop/src-tauri/src/services/tracking/player_tracking.rs` (comandos
`player_follow_snap`, `player_follow_start`, `player_follow_cancel`, evento `player-follow`,
salida temporal `tracking/<media>.seguir.json`), `frontend/.../player-follow-merge.ts` (sumar al
resultado, con pruebas), `automated-tracking-data.service.ts` (`addPlayerAt`, `movePlayerTo`,
`startFollow`, `cancelFollow`), `playback-panel.component.ts` y `timeline-panel.component.ts`.

**Diferencias con Metrica**: no reproduce el video detrás del motor mientras sigue (salta al
final); los demás jugadores siguen aunque uno se pierda (Metrica pausa todo en el primero); la
caja se corrige con «Mover jugador aquí» en vez de arrastrarla.

### Mejoras del seguidor (29 de noviembre, madrugada)

Medición sin verdad anotada (`Pruebas detectores Tobby/seguimiento/medir_seguimiento.py`):
8 jugadores por clip en 4 clips (cruce y 30 s de PSG, Bayern, Fenerbahçe después de su corte
de cámara), comparando con el tracking de clip completo y con el color de cada equipo, y
revisando a ojo las tiras de recortes cada 1 s (`resultados/tira-*.jpg`).

| Versión | Seg. seguidos (media) | Llegan al final | Se detienen | Cambio a un rival sin avisar (visto a ojo) |
|---|---|---|---|---|
| Primera | 9,0 | 5/32 | 27 | 1 (Bayern 4) |
| Decidir mirando adelante | 17,1 | 15/32 | 17 | 3 (Bayern 4, Fener 43, Fener 41) |
| CSRT de OpenCV (como Metrica, en Python) | 25,9 | 30/32 | 2 | ≥ 2 vistos (cruce 1, PSG 6) y 20 desacuerdos |

CSRT casi no se detiene porque no se da cuenta cuando cambia de persona; acertó la entrada de
Bayern 4 que el seguidor erró.

Cambios:
- **Error corregido**: `appearance::blend(a, b, alpha)` es `alpha·a + (1−alpha)·b`; el seguidor
  la llamaba con 0,1 y reemplazaba el 90 % del color del jugador por el de la última caja.
- **Equipo fijo** (idea de XFlagCV): al empezar se detecta a todos en el primer cuadro, se
  agrupan las camisetas (k-medias, hasta 4 grupos; los dos más grandes son los equipos) y una
  caja solo es del jugador si se parece a su equipo (o a su caja inicial) al menos 0,1 más que
  al rival.
- **Verificación de ida y vuelta** (`follow_run.rs`): después de seguir, se sigue hacia atrás
  desde la última caja de cada jugador (leyendo de a 25 cuadros); si no coinciden 3 cuadros
  seguidos, se corta ahí con el motivo «cambio». Si la vuelta se detiene antes, queda «revisar».
- **Velocidad**: una pasada del detector para todos los jugadores (hasta 4 recortes en mosaico
  dentro de la entrada de 416×416, porque el modelo acepta una imagen por pasada); un jugador
  solo (nadie a menos de 1,5 alturas) se detecta un cuadro de cada dos; el video se lee a 540p.

## Cruces entre compañeros (30 de diciembre de 2026)

`player_tracking/crossings.rs` revisa cada cruce cuando ya se recorrió todo el tramo (idea de ARC-SORT, con el movimiento en lugar de una red de apariencia). Compara posición y velocidad limpias de 0,9 s antes y después. Solo intercambia los números si la otra opción explica mucho mejor el movimiento y el color dice que son del mismo equipo; si no, no toca nada.

| Clips | Intercambios | Resultado |
|---|---|---|
| Con los que se ajustó: PSG ×3 y Bayern, 167 s | 1 | Correcto, visto a ojo (Bayern) |
| Nacional, por televisión, 30 s | 1, antes de exigir el mismo equipo | Error: pasó el número a un rival. Ya no lo hace |
| Nuevos: Fenerbahçe, Colombia (34 s), Tottenham, América y Villarreal, 274 s | 0 | Nada estropeado, nada corregido |

Es prudente pero aporta poco. Descartado: decidir en metros (estropeaba un cruce bueno) y marcar los dudosos (30 avisos en 274 s; de 15 mirados a ojo, casi todos iban bien). Los grupos y los cruces largos siguen sin resolverse.

`TOBBY_SIN_REVISAR_CRUCES=1` lo apaga para comparar.
