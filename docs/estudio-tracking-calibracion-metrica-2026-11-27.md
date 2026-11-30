# Tracking, calibración de cancha, ATD y Surface en Metrica Nexus · 27 de noviembre de 2026

Estudio del código reconstruido de Nexus (`metrica-nexus-research/reconstructed/src/app`) y de los archivos en claro de su instalación (`C:\Program Files\Metrica Nexus\resources\lib`). Es una **caracterización del comportamiento**: qué hace cada pieza, con qué datos y en qué orden. No se abrieron ni descifraron los modelos `.onnx` (están cifrados; ver la nota de alcance en la memoria del proyecto). No se copia código: es referencia para diseñar lo de Tobby.

## Resumen

| Pieza | Qué hace para el usuario | Dónde corre | Archivo que produce |
|---|---|---|---|
| **Tracking de jugadores** (manual asistido) | El analista marca jugadores con un clic; la app los sigue sola mientras reproduce | Librería nativa `local-tracking-js` | `.trk` por medio |
| **Calibración de cancha** (automática, manual y «mejorar este cuadro») | Relaciona cada cuadro con la cancha real en metros, aunque la cámara se mueva | `local-homography-js` + `onnxruntime-node` (modelo `field-model.onnx`) | `.cal` (cámara por cuadro) y `.scal` (estado) |
| **ATD** (datos de tracking automáticos) | Detecta y sigue a **todos** los jugadores de un tramo, sin clics | `metrica-dt-js` (detección + apariencia + tracking + cortes de escena) | `.trk` del tramo |
| **Surface** | Muestra sobre la cancha una superficie de valores (mapa de calor, control de espacio…) que se **importa** de afuera | JavaScript (lee JSON o binario) | Superficie importada |

Las cuatro dependen unas de otras: Surface y casi todo lo que se dibuja «sobre la cancha» necesitan calibración; el tracking guarda posiciones en metros solo si hay calibración; el ATD usa la calibración y produce el mismo `.trk` que el tracking manual.

Todo queda tras la licencia (`ProtectedFeature`): `LocalPlayerTracking`, `LocalFieldTracking`, `LocalFieldKeyframing` y `LocalAutomatedTrackingData`. **La calibración automática y el ATD solo funcionan con fútbol**; los demás deportes se calibran a mano.

---

## 1. Tracking de jugadores (`player-tracking.service.ts`, 1765 líneas)

### Cómo se usa

1. El analista hace clic sobre un jugador: se crea un **track** con una caja en ese cuadro (si no hay clic, una caja por defecto en el centro: 2 % de ancho y 7 % de alto de la imagen).
2. Pulsa «Iniciar tracking de jugadores»: el video se reproduce **mudo** y la librería sigue cada caja cuadro a cuadro.
3. Cualquier clic o tecla lo detiene en el cuadro actual. Al terminar se **suavizan** las trayectorias del tramo y se guardan.
4. Un track se puede partir, renombrar o borrar, y luce como dibujo (nombre y posición que siguen al jugador: `track-name.controller`, `track-position.controller`).

No es detección automática: el analista elige a quién seguir. Es el «tracking de jugadores» de las visualizaciones tácticas (flechas, conexiones, trazos que siguen a un jugador).

### Motor nativo (`local-tracking-js`)

| Función | Para qué |
|---|---|
| `Init(alCuadro, alTerminar, alFallar)` | Carga la librería una vez (solo en la ventana principal) |
| `SetupTracking(rutaVideo, cuadro, 25 fps, 540 px de alto, relleno 3,0, listo)` | Abre el **archivo de video** por su cuenta, a 540 p y 25 fps |
| `AddOrUpdateTrack(id, x, y, ancho, alto)` | Caja de cada jugador en píxeles de esa escala |
| `RemoveTrack`, `ClearTracks` | Quitar tracks |
| `StartTracking`, `StopTracking`, `Shutdown` | Ciclo de vida |

- La librería **decodifica el video ella misma** (no recibe cuadros del webview) y devuelve por cada cuadro la lista de cajas. Busca a cada jugador en una zona 3 veces mayor que su caja (`paddingFactor`).
- La app convierte cada caja a coordenadas normalizadas por la altura, con el **ancla en los pies** (centro abajo), que es el punto que se proyecta sobre la cancha.
- La reproducción va detrás del tracker: si el tracker se atrasa, baja la velocidad (entre 0,25× y 1×); si va adelante, la sube (`_increaseSpeed`, `_decreaseSpeed`, mínimo 10 cuadros de diferencia).

### Datos: archivo `.trk` (`TRK_`, versión 12)

- Cabecera: cuadros, cuadro inicial, fps, ancho y alto, cantidad de tracks, **equipos** y tracks por equipo, y banderas: coordenadas de video, coordenadas de cancha, balón, ids, **velocidades**, posesión, «revisar».
- Por cuadro y track, `float32`: caja normalizada en el video y/o **posición en la cancha** (si hay calibración, se calcula con el rayo de la cámara al piso: `transform2dTo3d`) y velocidad. Sin dato = `-200`; inválido = `-100`.
- Un `.trk` por medio, junto al proyecto; si dos secuencias comparten el medio, se copia antes de modificarlo.

---

## 2. Calibración de cancha (`field-tracking.service.ts`, 854 líneas; `local-field-calibration-queue.class.ts`, 1013)

### Tres formas de calibrar

| Forma | Qué hace | Motor |
|---|---|---|
| **Automática** («Tracking de campo automático») | Procesa todo el tramo de la secuencia (±10 s de margen) y escribe una cámara por cuadro. Pide confirmación por ser larga, y convertir el video si hace falta. **Solo fútbol** | `Start(desde, hasta, …)` sobre el archivo de video |
| **Mejorar este cuadro** | Vuelve a detectar en el cuadro actual (cuando la automática falló ahí) | `Detect(cuadro, …)` |
| **Manual** («Tracking de campo manual») | El analista marca puntos conocidos de la cancha (esquinas del área, centro…) en un cuadro; se calcula la cámara y se usa como cuadro clave | `Annotate(…)`; para diapositivas `ComputeCalibration` |

### Motor nativo (`local-homography-js` + `onnxruntime-node`)

- Prueba primero la GPU dedicada, luego la integrada y por último la CPU (`devicesIndex = [0, 1, -1]`).
- `SetupData(rutaVideo, rutaSalida, configCortesDeEscena)`: también abre el video por su cuenta y usa el detector de **cortes de escena** (`detection-scene.config`: video reducido a 135 px de alto, umbral 15, mínimo 2 s entre cortes) para reiniciar la cámara en cada cambio de plano.
- `SetupField(largo, ancho, tipo de cancha, filas, columnas)`: la geometría de la cancha (fútbol 105 × 68 m por defecto, o cuadrícula personalizada).
- `ComputeHomography(puntos)` y `ComputeCalibration(puntos, ancho, alto)`: de puntos marcados a homografía 3 × 3 o a cámara completa.
- El modelo `field-model.onnx` (272 MB, cifrado) detecta los **puntos de la cancha** en cada cuadro; `field-filters.bin` acompaña al modelo.

### Qué hay dentro del motor (tabla de importaciones de `local-homography.dll`)

Sin desensamblar ni descifrar nada: solo las funciones que la DLL importa y sus mensajes de registro.

- **Inferencia con ONNX Runtime** (`onnxruntime.dll`, clase `ONNXModel::Predict`), no con el módulo DNN de OpenCV. El video lo lee con FFmpeg (`avformat`, `avutil`).
- **OpenCV 4.9** (`opencv_world490.dll`) para todo lo demás:
  - `filter2D` + `minMaxLoc`: suavizar y buscar el máximo de cada mapa → el modelo da **mapas de calor de puntos**. `field-filters.bin` (sin cifrar) es **un filtro gaussiano de 25 × 25** (σ ≈ 5,65, separable, suma 1, máximo en el centro) **copiado para 33 canales** (orden fila × columna × canal): encaja con suavizar **33 mapas de calor**, uno por punto de la cancha, antes de buscar el máximo. Comprobado por su estructura; que `filter2D` lo use en ejecución es lo esperable, pero no se observó.
  - `findHomography`: puntos → homografía (RANSAC).
  - `calibrateCamera` + `projectPoints`: de la homografía a la **cámara completa** («conversion from homography to calibration»).
  - `ORB::create`, `DescriptorMatcher::knnMatch` y `calcOpticalFlowPyrLK`: **siguen la homografía entre cuadros** con rasgos ORB y flujo óptico («Tracking homographies», «Track homographies after re-detection»), así que el modelo no corre en todos los cuadros.
- **Detector de cortes de plano** (`DetectionSceneAPI::HasChanged`) que fuerza una nueva detección.
- **Suavizado en el tiempo** (`SetSmoothingParam`, «Smoothing process…»).
- **Detección guiada por una calibración previa** (`HomographyDetectionDataFromCalibration`): vuelve a buscar los puntos partiendo de la cámara anterior.

Es el mismo esquema que el planeado para Tobby (puntos por mapas de calor, RANSAC, propagación entre cuadros clave, cortes de plano, suavizado). La arquitectura del modelo sigue sin conocerse; por sus 272 MB sería un backbone grande (del orden de 60–70 M de parámetros), pero es solo una estimación por tamaño.

### Datos: archivo `.cal` (`CAL_`, versión 3) y `.scal`

- Cabecera: fps, ancho, alto, **largo y ancho de la cancha**, tipo, filas y columnas.
- **Por cuadro, 16 `float32`: una cámara completa** — traslación (3), rotación Rodrigues (3), focal (2), centro óptico (2) y **error** (posición 15). No es solo una homografía: con la cámara se pueden dibujar cosas **en 3D** sobre la cancha (`Field3d`) y proyectar los pies de un jugador al piso.
- `.scal`: el estado de cada cuadro (procesado, válido, anotado a mano) para mostrar el progreso y qué falta.

---

## 3. ATD: datos de tracking automáticos (`automated-tracking-data.service.ts`, 366; `local-atd-queue.class.ts`, 486)

### Qué hace

Sigue a **todos los jugadores** de un tramo sin clics y escribe un `.trk` completo (con equipos). Es lo que alimenta las visualizaciones que necesitan a todo el equipo (líneas defensivas, superficies, distancias entre jugadores).

### Motor nativo (`metrica-dt-js`)

`Start(rutaVideo, 25 fps, …, cortes de escena, detección, apariencia, tracking, …, dispositivo, desde, hasta, rutaSalida)` procesa el tramo; `Detect(cuadroRGBA, ancho, alto)` detecta en un solo cuadro (para previsualizar). Las configuraciones están **en claro** en la instalación:

| Etapa | Archivo | Datos clave |
|---|---|---|
| Cortes de escena | `detection-scene.config` | 135 px de alto, umbral 15, 2 s mínimo |
| Detección | `player-detection.config` | `player-model.onnx` (tiny-YOLOv3, 416 × 416, **una clase**: persona), NMS 0,4, confianza 0,2 |
| Apariencia (re-identificación) | `appearance-onnx.config` | `appearance-model.onnx`, **red siamesa** |
| Tracking | `player-tracking.config` | Ver abajo |

`player-tracking.config` (43 parámetros) describe el tracker:

- **Asociación por umbrales en dos pasadas:** coincidencia alta 0,4 y baja 0,2 (al estilo ByteTrack), confianza alta 0,5.
- **Filtro de Kalman** de posición y velocidad (pesos 0,05 y 0,00625), interpolación de huecos de hasta 1 s y suavizado de 0,44 s.
- **Apariencia:** afinidad mínima 0,4; la firma de cada jugador se actualiza cada 0,12–0,36 s y se recuerda 2 s.
- **Re-enlace:** un track perdido puede unirse a otro nuevo hasta **10 s** después.
- **Oclusiones:** se agranda la caja 1,5× cuando dos jugadores se tapan.
- **Equipos:** agrupamiento por apariencia con **medoides** (búfer de 300, actualizado cada 8 s, con al menos 3 jugadores).

Pide la calibración de cancha (para posiciones en metros y para descartar lo que está fuera) y produce el mismo formato `.trk` que el tracking manual.

---

## 4. Surface (`surface.service.ts`, 240; `surface.renderer.ts`, 228)

- **No se calcula en Nexus: se importa.** «Importar nueva…» lee un **JSON** con fps, tamaño de una cuadrícula (ancho × alto), límites de valor (bajo y alto) y **un fotograma de valores por cuadro**; se guarda en un binario propio.
- Se dibuja sobre la cancha calibrada como una superficie coloreada (mapa de calor, control de espacio, probabilidad de pase, lo que haya calculado otra herramienta).
- Se puede renombrar, volver a vincular o quitar, y tener varias por medio.

---

## 5. Qué depende de esto en Tobby

- **13 de las 70 visualizaciones** (4 necesitan tracking, 9 cancha calibrada). Tobby ya las marca como no disponibles (`builtinUnavailableReason`).
- Las variables de texto de **velocidad, distancia y distancia recorrida**.
- La pestaña «Tracking de Campo» del tablero (deporte, unidad, largo, ancho, celdas).
- Surface.

## 6. Qué significa para Tobby

### Lo que Tobby ya tiene (fuera de la app)

- **Detectores propios** (D-FINE-S y YOLOX-Nano con mosaico, v6), con dos clases (jugador, árbitro) y mejores números que el tiny-YOLOv3 de una clase de Nexus en las pruebas propias.
- **Calibración:** herramienta manual de 4 puntos (homografía) y un cuaderno HRNet-W18 de 32 puntos listo pero **sin entrenar**.
- Pruebas de **rol por trayectoria** (color del partido + máximo 3 árbitros), que es lo que Nexus resuelve con medoides de apariencia.
- En la app: `FieldType` con 21 deportes (Rust), los placeholders `field-calibration.controller.ts` y `crates/tracking-engine`, y los modelos de las visualizaciones.

### Decisiones de diseño que salen del estudio

1. **Guardar una cámara por cuadro, no solo una homografía.** Es lo que permite dibujar en 3D y proyectar pies al piso con la cámara moviéndose. Para empezar, la homografía sirve para 2D (la de 4 puntos ya existe); el formato debería dejar lugar para la cámara completa.
2. **Procesar el archivo en Rust, no cuadros desde el webview.** Nexus abre el video directamente en la librería nativa. Los **540 p y 25 fps** están confirmados para el tracker asistido de jugadores, no para el calibrador de cancha; en este último solo está confirmado que el detector de cortes usa 135 px de alto. En Tobby, FFmpeg ya decodifica en Rust: es el lugar natural (y en 4 GB, mandar cuadros por IPC fue lo más caro de la exportación).
3. **Cortes de escena primero.** Barato (video a 135 px) y necesario: la calibración y el tracking se reinician en cada cambio de plano.
4. **Calibración automática = puntos de cancha + RANSAC**, con «mejorar este cuadro» y cuadros clave manuales para corregir. Coincide con el diseño HRNet ya preparado.
5. **Tracking por detección:** el detector propio + asociación en dos pasadas (alta/baja confianza) + Kalman + re-enlace por apariencia hasta 10 s + equipos por agrupamiento. Los parámetros de `player-tracking.config` dan valores de partida razonables (no hay que copiarlos: son números de configuración, y los propios deben salir de las pruebas de Tobby).
6. **Un solo formato de tracks** para el tracking asistido (clic) y el automático, con posiciones en video y en metros, equipos y velocidades.
7. **Surface como importación** (JSON de cuadrícula por cuadro) es barato de hacer una vez que haya calibración.

### Orden sugerido

1. **Entrenar y medir el HRNet de cancha** (Kaggle) y portar la calibración a la app: homografía por cuadro con cortes de escena, «mejorar este cuadro» y cuadros clave manuales. Desbloquea 9 visualizaciones y el filtro de personas fuera de la cancha.
2. **Tracking asistido** (clic + seguir), con el detector propio y asociación simple: desbloquea las visualizaciones de tracking y las velocidades.
3. **Tracking automático de todo el equipo** (equivalente al ATD), con equipos y rol por trayectoria.
4. **Surface** (importación).
5. **Otros deportes** para la calibración manual (la geometría ya está modelada en `FieldType`).

Todo en el equipo de 4 GB: procesar en Rust por tramos, a 540 p, con el acelerador validado contra la CPU (lección de las pruebas de detectores).

---

## 7. Auditoría exhaustiva de la calibración de cancha

### 7.1 Alcance y grado de certeza

La auditoría corresponde a **Metrica Nexus 2.1.0 para Windows**, instalada en
`C:\Program Files\Metrica Nexus`. Se cruzaron tres clases de evidencia:

1. **Confirmado por JavaScript/TypeScript reconstruido:** interfaz, reglas de disponibilidad, parámetros enviados a la librería, formatos binarios y consumo de la calibración.
2. **Confirmado estáticamente en los artefactos distribuidos:** nombres de API, dependencias e importaciones de `local-homography.dll`, recursos instalados y mensajes internos. Esto prueba que esas piezas existen en el binario, no que se recorran en todos los videos.
3. **Inferido:** la interpretación de `field-filters.bin` como suavizado de mapas de calor y ciertos detalles del orden interno del algoritmo. Las inferencias se marcan como tales.

No se descifró ni se reconstruyó `field-model.onnx`, no se copió código nativo y no se observó una ejecución instrumentada del motor. Por tanto, la arquitectura exacta de la red, sus tensores, umbrales aprendidos y conjunto de entrenamiento siguen siendo desconocidos.

### 7.2 Artefactos instalados

| Artefacto | Tamaño observado | Función comprobada |
|---|---:|---|
| `field-model.onnx` | 285.719.764 bytes | Modelo que recibe `SetupDetectorFromCNN`; su contenido no presenta una cabecera ONNX legible y está protegido/ofuscado |
| `field-filters.bin` | 82.500 bytes | 20.625 `float32`: filtro 25 × 25 repetido en 33 canales |
| `local-homography-js.node` | 143.872 bytes | Puente Node/N-API entre Electron y C++ |
| `local-homography.dll` | 469.504 bytes | Orquestación nativa de detección, homografía, cámara y seguimiento temporal |
| `opencv_world490.dll` | 43.975.680 bytes | OpenCV 4.9 |
| `onnxruntime.dll` | 13.808.576 bytes | Inferencia del modelo |
| `detection-scene.dll` y `.config` | 74.240 y 56 bytes | Detección de cortes de plano |

La aplicación importa `onnxruntime-node` antes de iniciar el calibrador porque, según un comentario del propio programa, eso habilita DirectML en Windows. Prueba dispositivos en este orden: índice 0, índice 1 y CPU (`-1`). Si se inicia en modo CPU, omite las GPU.

### 7.3 Flujo completo desde la interfaz

#### Preparación común

1. La secuencia activa aporta el primer medio (`mediaIndex = 0`; el código aún contiene un TODO para selección real de medio).
2. El usuario define deporte, unidad, largo, ancho y orientación. Las filas/columnas solo aparecen para la cuadrícula personalizada.
3. Se construye un modelo geométrico normalizado de la cancha con sus puntos reconocibles.
4. Si la tarea puede tardar, Nexus pide confirmación y verifica que el video tenga un formato procesable; puede solicitar conversión.
5. La librería recibe la ruta del video, la ruta del `.cal` de salida y `detection-scene.config`.
6. El intervalo solicitado es la secuencia visible más un margen de **10 segundos antes y después**, limitado por los extremos del video.

La orientación de 0–90° rota principalmente el diagrama de ayuda del selector manual para que resulte más cómodo identificar puntos. La geometría real sigue determinada por las correspondencias y las dimensiones de la cancha.

#### Automática

1. Solo se habilita automáticamente para **fútbol** y cuando todavía no hay una calibración cargada.
2. `SetupDetectorFromCNN(modelo, filtros, dispositivo, true, ...)` prepara el detector.
3. `SetupData(video, salida, configuración de cortes, ...)` abre el medio en el motor nativo.
4. `SetupField(largo, ancho, tipo, filas, columnas)` fija la geometría.
5. `Start(startFrame, endFrame, fromFrame, toFrame, offsetFrame, ...)` procesa el tramo.
6. Al finalizar se recargan `.cal` y `.scal`, y se actualiza la fecha de calibración del medio.

Si ya existe un `.cal` cuyo encabezado cubre exactamente `fromFrame..toFrame`, Nexus no repite el procesamiento completo.

#### «Mejorar este cuadro»

1. Solo aparece para un video de fútbol con calibración **local** ya cargada.
2. Envía el cuadro actual y los mismos límites temporales a `Detect(...)`.
3. El motor vuelve a detectar/recalcular ese punto de anclaje temporal y actualiza la calibración alrededor de él.
4. No se permite editar de esta manera una calibración marcada como procedente de la nube.

#### Manual por cuadros clave

1. El panel muestra una cancha 2D con todos los puntos geométricos disponibles.
2. El usuario selecciona en ese diagrama una esquina/intersección conocida.
3. Luego coloca el punto correspondiente sobre el video. También puede arrastrar puntos ya colocados.
4. Cada cambio llama a `ComputeHomography(...)` y actualiza inmediatamente la proyección completa sobre el video.
5. La interfaz exige al menos cuatro referencias que formen cuatro ángulos no planos; así evita una solución hecha solamente con puntos colineales.
6. Al pulsar Procesar, `Annotate(...)` convierte ese cuadro en ancla manual y el motor propaga/reconcilia la calibración con las transiciones temporales.

Al seleccionar el primer punto de una calibración nueva, Nexus inicia en segundo plano `prepare`: llama a `Annotate` sin puntos para precalcular las transiciones entre cuadros. Así, cuando el usuario termina de colocar los puntos, parte del trabajo temporal ya está hecho.

El modelo manual de fútbol expone **40 referencias geométricas**: cuatro esquinas, esquinas de ambas áreas, línea central, círculo, puntos de penalti y extensiones de líneas. Esto no implica que la red automática produzca 40 canales.

#### Imágenes y diapositivas

- Una imagen puede pasar por `ComputeCalibrationFromImage(buffer, ancho, alto, 4, ...)`.
- Una calibración manual estática usa `ComputeCalibration(...)`.
- El resultado único se replica en todos los cuadros lógicos del medio mediante `FieldCalibrationWriter.fill`.

### 7.4 Qué hace el motor nativo

#### Observado directamente

El binario importa o expone:

- ONNX Runtime para inferencia.
- OpenCV `filter2D` y `minMaxLoc`.
- OpenCV `findHomography`.
- OpenCV `calibrateCamera` y `projectPoints`.
- OpenCV `ORB::create`, `DescriptorMatcher::knnMatch` y `calcOpticalFlowPyrLK`.
- El detector de escenas `DetectionSceneAPI::HasChanged`.
- Operaciones `Start`, `Detect`, `Annotate`, `ComputeHomography`, `ComputeCalibration`, `ComputeCalibrationFromImage`, `Stop` y `SetSmoothingParam`.

Los mensajes embebidos describen fases como «Computing transitions», «DetectOnFrame», «Scene changed», «Re-Detection», «Tracking homographies», «Track homographies after re-detection», «Smoothing process» y «conversion from homography to calibration».

#### Secuencia más probable, sustentada por esas evidencias

1. Decodifica el video nativamente; aparecen tanto `cv::VideoCapture` como funciones `avformat_*` de FFmpeg.
2. Detecta cambios de plano sobre una versión de 135 px de alto. La configuración instalada usa umbral 15, separación mínima de 2 s y ventana de 0,4 s.
3. En cuadros de detección ejecuta el modelo ONNX para localizar referencias de cancha.
4. Suaviza cada mapa con `filter2D` y obtiene su máximo con `minMaxLoc`.
5. Ajusta la homografía con `findHomography`, descartando correspondencias incompatibles.
6. Convierte la homografía en parámetros completos de cámara mediante calibración/proyección.
7. Entre detecciones propaga la transformación con ORB, coincidencias KNN y flujo óptico piramidal Lucas–Kanade.
8. Ante un corte o pérdida de calidad, vuelve a detectar.
9. Suaviza la serie temporal y escribe una cámara por cuadro.

El paso 4 es una **inferencia fuerte**: `field-filters.bin` contiene exactamente un núcleo gaussiano simétrico 25 × 25, suma aproximadamente 1, máximo central 0,005271853 y está copiado idénticamente en 33 canales. Esto encaja con 33 mapas de calor, pero el tensor del ONNX protegido no se pudo inspeccionar; por eso «33 puntos automáticos» no se considera demostrado al 100 %.

`SetupDetectorFromCalibration` y `SetSmoothingParam` existen en la API nativa, pero no se encontró una llamada activa desde el flujo JavaScript reconstruido de Nexus 2.1.0. Pueden ser capacidades reservadas, valores con configuración predeterminada o rutas usadas internamente; no deben presentarse como controles visibles actuales.

### 7.5 Modelo geométrico y deportes

Nexus contiene modelos geométricos para 21 variantes: fútbol, fútbol americano NFL/NCAA, béisbol, baloncesto NBA/NCAA/FIBA, hockey de campo, rugby union/league, futsal, hockey hielo IIHF/NHL, balonmano, tenis, fútbol gaélico, netball, voleibol, pádel, lacrosse y cuadrícula personalizada.

- El fútbol usa 105 × 68 m por defecto y admite 90–120 × 45–90 m.
- El orden de tipos y puntos debe coincidir con la implementación C++.
- La calibración manual puede usar los modelos de todos esos deportes.
- La detección automática y «mejorar este cuadro» están restringidas por la interfaz a fútbol.

### 7.6 Archivos producidos

#### `.cal`: cámara por cuadro

Formato `CAL_`, versión 3. El encabezado guarda fps, resolución, rango de cuadros, dimensiones reales, deporte, filas/columnas y metadatos opcionales.

Cada cuadro contiene **16 `float32`**:

| Índices | Contenido |
|---:|---|
| 0–2 | Traslación de cámara |
| 3–5 | Rotación en vector de Rodrigues |
| 6–7 | Focales `fx`, `fy` |
| 8–9 | Centro principal `cx`, `cy` |
| 10–14 | Cinco coeficientes de distorsión `k1, k2, p1, p2, k3` |
| 15 | Calidad/error de calibración; el lector de Nexus lo expone como `getError()` |

Una corrección al resumen anterior: son **cinco** coeficientes de distorsión, no cuatro. Los comentarios del descriptor mezclan las palabras confianza y error para el último valor; el consumidor lo denomina error, pero su definición numérica exacta dentro del motor sigue sin estar documentada.

#### `.scal`: estado y homografías auxiliares

Formato `SCAL`, versión 3. Cada cuadro contiene:

- Matriz 3 × 3 de transición hacia el cuadro siguiente.
- Tipo entero: `0 EMPTY`, `1 AUTO`, `2 USER_AUTO`, `3 USER_MANUAL`.
- Matriz 3 × 3 detectada o anotada en ese cuadro.

Este archivo permite distinguir qué provino del modelo, qué fue una mejora solicitada y qué fue marcado manualmente. Cuando existe `.cal` sin `.scal`, Nexus lo interpreta como calibración externa/nube y evita editarla localmente.

#### Comprobación contra archivos reales producidos por Nexus

Se analizaron, sin modificarlos, tres pares `.cal/.scal` existentes en un proyecto local. En los seis archivos, el tamaño físico coincide exactamente con el encabezado y el tamaño de registro deducidos: 64 bytes por cuadro en `.cal` y 76 en `.scal`.

| Caso | FPS | Cuadros del tramo | Anclas registradas en `.scal` | Resultado en `.cal` |
|---|---:|---:|---|---|
| Corrección manual | 25 | 105 | 1 `USER_MANUAL` | 105 cuadros válidos |
| Corrección manual | 50 | 370 | 1 `USER_MANUAL` | 370 cuadros válidos |
| Automática + mejora | 50 | 1.170 | 3 `AUTO` + 1 `USER_AUTO` | 1.170 cuadros válidos |

Esto confirma una propiedad central: Nexus no necesita ejecutar/guardar una detección independiente en todos los cuadros. Un número pequeño de anclas produce una calibración continua mediante las matrices de transición y el seguimiento temporal.

En el caso automático de 1.170 cuadros se encontraron **1.169 matrices de transición** —una por cada enlace entre cuadros consecutivos— y solo 4 matrices de ancla. Es evidencia directa del esquema «detectar ocasionalmente y propagar entre detecciones».

Los `.cal` contenían además exactamente 10 segundos de registros inválidos antes y después del tramo activo: 250 + 250 cuadros a 25 fps y 500 + 500 a 50 fps. Esto valida el margen temporal calculado por `DefaultOffset = 10000`.

En estas muestras, el valor 15 fue `1.0` en todos los cuadros válidos. Eso se parece más a una confianza/validez normalizada que a un error de reproyección bruto, aunque el consumidor TypeScript lo llame `getError()`. Sin más muestras —especialmente calibraciones automáticas deficientes— su semántica exacta continúa abierta.

Los cinco campos de distorsión fueron `0.0` en los 1.170 cuadros del caso automático inspeccionado. El formato los reserva, pero esta muestra no demuestra que Nexus estime distorsión óptica en el flujo habitual. También se observó `fx = fy` en ese caso, mientras el centro principal y la focal variaban con el movimiento/zoom de cámara.

### 7.7 Sistema de coordenadas y uso posterior

La interfaz normaliza por la **altura** del video:

- Video: `x ∈ [0, ancho/alto]`, `y ∈ [0,1]`.
- Cancha normalizada: `x ∈ [0,1]`, `y ∈ [0, anchoCancha/largoCancha]`, plano `z=0`.

La cámara completa permite:

- `transform3dTo2d`: proyectar una coordenada de cancha o un objeto 3D al video.
- `transform2dTo3d`: intersectar un píxel —normalmente el centro inferior de la caja del jugador— con el plano del césped.
- Crear matrices de vista/proyección para Three.js.
- Calcular factores de escala locales, porque un metro no ocupa los mismos píxeles cerca y lejos de la cámara.
- Orientar objetos según el cuadrante desde el que mira la cámara.

Por eso Nexus no se limita a guardar una homografía. La homografía resuelve el piso 2D; los parámetros de cámara permiten altura, perspectiva y visualizaciones 3D coherentes.

### 7.8 Estados, restricciones y fallos contemplados

- Solo procesa una acción pesada a la vez mediante una cola.
- Puede cancelar con `Stop` al cambiar de secuencia o pulsar Cancelar.
- Copia los archivos antes de modificar una calibración compartida por varias secuencias.
- No inicia si falta el video, si la conversión fue rechazada o si el motor no pudo inicializar ningún dispositivo.
- La interfaz deshabilita deporte y dimensiones cuando ya existe un archivo de calibración; para cambiarlos se elimina primero el tracking de campo.
- El motor registra cuadros sin puntos, homografías inválidas, fallos de conversión a cámara y errores de detección.
- El código actual opera sobre el primer medio de la secuencia; no demuestra calibración simultánea de varias cámaras.

### 7.9 Qué sigue siendo desconocido

1. Arquitectura, normalización de entrada y resolución exacta de `field-model.onnx`.
2. Conjunto de entrenamiento y datos de validación.
3. Umbrales de confianza, método exacto de RANSAC y criterio interno de re-detección.
4. Frecuencia exacta con la que ejecuta la red frente a flujo óptico.
5. Significado y escala exactos del valor 15 del `.cal`.
6. Parámetro de suavizado predeterminado.
7. Resolución/fps internos del calibrador automático. No deben confundirse con los 540p/25 fps confirmados para el tracker de jugadores.
8. Cómo usa los cinco coeficientes de distorsión el renderer final: el archivo los conserva, pero las funciones TypeScript de proyección inspeccionadas usan focal, centro, rotación y traslación sin aplicar distorsión explícita.

### 7.10 Traducción correcta al diseño propio de Tobby

No necesitamos reproducir la librería de Metrica. La funcionalidad propia equivalente debe separar:

1. **Detector de puntos:** small-v2/HRNet/MobileNetV3 mediante ONNX Runtime.
2. **Validación geométrica:** OpenCV, homografía robusta, inliers y error de reproyección.
3. **Conversión a cámara:** intrínsecos/extrínsecos y distorsión cuando haya evidencia suficiente.
4. **Propagación temporal:** flujo óptico y ORB entre cuadros clave.
5. **Cortes de plano:** reinicio explícito de la cadena.
6. **Corrección humana:** selección de punto de cancha, colocación sobre video, vista previa inmediata y cuadro clave manual.
7. **Control de calidad:** re-detección automática cuando caen los inliers o sube el error.
8. **Persistencia propia:** formato versionado de cámara y estado por cuadro, sin reutilizar `.cal`, `.scal` ni recursos de Metrica.

El criterio de éxito para Tobby no debe ser que «se vea alineado» en un cuadro. Debe medir error de reproyección, error en metros sobre puntos reservados, continuidad temporal, recuperación tras cortes y tiempo/RAM en CPU y GPU. Para fuera de juego debe añadirse el error del pie del jugador y del instante del pase; la calibración por sí sola no resuelve la decisión reglamentaria.

### 7.11 Deriva durante paneo y zoom: evidencia y corrección propia

La inspección estática de `local-homography.dll` de Nexus 2.1.0 encontró las
cadenas de progreso `Computing transitions`, `DetectOnFrame (scene change)`,
`Re-Detection`, `Track homographies after re-detection`, `Smoothing process` y
`To calibration data`. El binario importa además `calcOpticalFlowPyrLK`,
`findHomography`, `perspectiveTransform`, `calibrateCamera`, `ORB` y `filter2D`.
Los mapas de fuentes de `app.asar` confirman que `Start`, `Detect` y `Annotate`
reciben el intervalo de trabajo completo; la preparación manual invoca
`Annotate` sin puntos para precalcular las transiciones.

Esto demuestra una tubería por pasadas: segmentación/transiciones, anclas,
propagación, redetección, nueva propagación y suavizado. No demuestra todavía
los umbrales numéricos ni que cada importación de OpenCV participe siempre en
el camino principal.

La primera corrección propia de Tobby quedó aplicada al estimador temporal:

- LK se valida hacia delante y hacia atrás, con un error máximo de 1,5 píxeles
  en la imagen de trabajo.
- Se exigen al menos 18 correspondencias RANSAC, 55 % de inliers y referencias
  repartidas por una porción suficiente de ancho y alto; un grupo coherente
  concentrado en una tribuna o jugador ya no representa a toda la cámara.
- Paneos, desplazamientos verticales o zoom fuertes adelantan la redetección en
  lugar de esperar al intervalo periódico.
- Una homografía propagada puede vivir como máximo dos intervalos sin una nueva
  ancla confirmada. Si no se recupera, se deja un hueco en vez de dibujar una
  cancha falsa.
- La pasada hacia atrás obedece el mismo límite. Solo una ancla confirmada, no
  otra estimación propagada, reinicia el presupuesto.
- Los cortes de escena siguen siendo fronteras duras y el suavizado no mueve
  anclas manuales ni cruza escenas.

Después de la propagación hacia delante y atrás, Tobby reconcilia ahora cada
par de anclas de una misma escena. Proyecta ocho referencias distribuidas de la
cancha desde ambos extremos, interpola esas posiciones en el tiempo y vuelve a
estimar una homografía robusta para cada cuadro intermedio. No promedia los
coeficientes de las matrices, no cruza cortes y no desplaza las anclas. De este
modo la corrección acumulada se reparte a lo largo de la transición en lugar de
aparecer como un salto al llegar a la siguiente detección.

La comparación repetible se ejecutó sobre el mismo tramo real de 20 segundos
de `PSG v BARCELONA Tactical Camera.mkv`, a 12,5 fps (250 cuadros), con siete
referencias fijas de cancha para medir el desplazamiento entre cuadros:

| Medida | Resultado anterior | Resultado corregido |
| --- | ---: | ---: |
| Anclas confirmadas | 10 | 11 |
| Cuadros propagados | 240 | 239 |
| Huecos | 0 | 0 |
| Desplazamiento medio | 5,61 px | 4,73 px |
| Percentil 95 | 15,71 px | 9,98 px |
| Salto máximo | 74,76 px | 17,92 px |
| Salto en el ancla del cuadro 200 | 74,76 px | 10,21 px |
| Tiempo de CPU en esta ejecución | 284,1 s | 365,3 s |

El latigazo observado durante el paneo se redujo un 86,3 % en el cuadro donde
ocurría y el máximo de todo el tramo un 76,0 %. El costo de esta configuración
fue un 28,6 % más de tiempo frente al resultado original; debe optimizarse y
medirse en más equipos antes de fijar el perfil destinado a 4 GB de RAM.

Verificación del bloque: 58 pruebas del motor de tracking/calibración pasaron,
con 0 fallos y un benchmark ignorado; también pasaron las 5 pruebas unitarias
de la integración Tauri de calibración. La prueba real aislada pasó y dejó su
resultado fuera del proyecto del usuario.

La estructura de comportamiento ya coincide con la evidencia observable de
Metrica: anclas, propagación temporal, fronteras de escena, redetección,
segunda reconciliación y suavizado. Esto no demuestra identidad interna ni
paridad numérica con Metrica: sus umbrales, pesos, selección exacta de rasgos y
orden detallado de operaciones permanecen privados. La siguiente validación de
paridad debe ejecutar ambos programas sobre los mismos clips y medir la misma
verdad de referencia, especialmente en cortes, zoom fuerte, cámara propia y
planos TV.

## Optimización y reanudación propias de Tobby (29 de noviembre de 2026)

Tobby dejó de redetectar la cancha obligatoriamente cada dos segundos. La
inferencia se ejecuta al comenzar, ante un corte, cuando falla el flujo óptico,
cuando no se puede propagar una homografía o al vencer un límite de seguridad
de diez segundos. El movimiento sigue calculándose entre cuadros, a 360 px de
alto; los cortes conservan su análisis separado a 135 px.

El backend intenta DirectML en las GPU 0 y 1 antes de CPU y comunica a la
interfaz el dispositivo realmente elegido. Los errores completos del fallback
quedan en el log. El archivo final conserva el dispositivo y la cantidad de
cuadros recuperados.

Cada 50 cuadros y también al cancelar se guarda un cache propio de Tobby junto
al resultado (`.cache.json`). Contiene transiciones, escenas, marcas de tiempo,
anclas y huecos. Se valida contra ruta, tamaño y fecha del video, tramo, FPS,
resolución, dimensiones de cancha y versiones de ambos modelos. Al reanudar se
decodifica hasta el punto guardado, pero no se repiten el flujo óptico ni las
inferencias anteriores. Las escrituras son atómicas y la caché se borra al
terminar, eliminar, corregir manualmente o mejorar un cuadro.

En el mismo tramo de 20 s y 250 cuadros usado arriba, la ejecución optimizada
en `release` tardó **22,0 s** con **DirectML GPU 0**: 2 anclas confirmadas, 248
cuadros propagados y 0 huecos. Frente a los 365,3 s de la medición anterior en
desarrollo, el tiempo observado bajó aproximadamente 16,6 veces. Parte de la
diferencia corresponde a `release`; la reducción de 11 a 2 anclas demuestra
además que se eliminaron redetecciones innecesarias.

## Cámara proyectiva continua y prueba de reanudación (29 de noviembre de 2026)

El movimiento temporal dejó de limitarse a traslación, rotación y escala
uniforme: Tobby estima una transformación afín robusta con RANSAC, validación
Lucas–Kanade hacia delante/atrás, soporte espacial y límites de escala y
cizalla. Esto permite seguir paneo, zoom distinto por eje y la perspectiva
moderada de una cámara TV sin aceptar deformaciones extremas.

El formato propio de calibración pasó a versión 2 y cada cámara puede guardar
una matriz proyectiva 3 × 4. La matriz se propaga con la misma transición que
la homografía y, después de reconciliar anclas y suavizar, sus columnas del
plano Z=0 se vuelven a sincronizar con la homografía final. Por tanto, una
línea 2D y un objeto 3D apoyado en el césped parten exactamente del mismo
plano; la dirección vertical conserva la estimación de la cámara. La lectura
de archivos v1 se mantiene por compatibilidad, pero un resultado v1 ya no se
reutiliza como trabajo v2 terminado.

Una sola homografía plana no determina de manera única focal, centro principal
y pose. Tobby ya no borra la cámara cuando el centro principal supuesto no
explica perfectamente la vista: conserva el plano exacto, calcula una vertical
plausible y reduce `confidence` según el desacuerdo. La interfaz valida las 12
entradas finitas, proyecta cancha→video en 2D y 3D y también video→cancha en
metros.

Prueba real repetida sobre `PSG v BARCELONA Tactical Camera.mkv`, 20 s a 12,5
fps (250 cuadros), compilación `release`:

| Medida | Resultado |
| --- | ---: |
| Dispositivo | DirectML GPU 0 |
| Tiempo efectivo | 17,3 s |
| Anclas | 10 |
| Cuadros propagados | 240 |
| Huecos | 0 |
| Cuadros con cámara 3D | 250/250 |
| Cuadros con matriz 3 × 4 | 250/250 |
| Diferencia máxima entre plano 3D y homografía | 0 |

También se canceló el mismo trabajo a los 3,5 s y se reanudó desde su caché:
recuperó 17 cuadros, terminó en 15,7 s adicionales y volvió a producir 250/250
cámaras sin huecos. Esto comprueba la reanudación; no es una estimación.

En ese corte, la verificación acumulada fue: 65 pruebas del motor pasaron y una de
rendimiento quedó ignorada; las 8 pruebas Tauri de calibración pasaron y una
prueba real quedó ignorada por defecto; la suite completa de la interfaz pasó
con 82 archivos y 924 pruebas. En ese momento seguía pendiente medir verdad de
referencia en más cámaras y resoluciones, sustituir los pesos legacy por el
modelo propio de 40 puntos cuando estuviera entrenado y conectar las
visualizaciones 3D finales a esta matriz. El apartado siguiente actualiza ese
estado.

## 16. Cierre de cámara 3D y banco por tipo de video (29 de noviembre)

Las formas 3D ya no usan siempre la cámara genérica del lienzo. Cuando existe
una calibración v2, Tobby compone la matriz proyectiva cancha→video con el
rectángulo real del video y el zoom/desplazamiento del lienzo. La cámara
calibrada permanece activa aunque se oculten las líneas turquesa de diagnóstico.
Una forma 3D nueva guarda además su posición normalizada sobre la cancha; los
proyectos anteriores siguen usando la posición de pantalla como compatibilidad.
Radares que declaran una cámara propia no cambian.

La suite completa de la interfaz, incluida la equivalencia exacta entre
proyección 2D y cámara 3D con letterbox y zoom, terminó con **83 archivos y 928
pruebas aprobadas**.

Pruebas temporales reales en el ejecutable Rust `release`, a 12,5 fps:

| Fuente | Resolución | Tramo | Dispositivo | Anclas | Propagados | Huecos | Tiempo |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| Bayern–Arsenal, toma táctica amplia | 1920×1080 | 10 s | DirectML GPU 0 | 5 | 120 | 0 | 6,7 s |
| Real Madrid–Villarreal, cámara TV | 1920×1080 | 10 s | DirectML GPU 0 | 5 | 119 | 0 | 7,8 s |
| Bayern–Arsenal reescalado para el banco | 3840×2160 | 5 s | DirectML GPU 0 | 3 | 60 | 0 | 6,7 s |

En el caso 4K el proceso de prueba alcanzó **210,7 MiB** de memoria residente.
Esto valida el motor aislado, no certifica todavía el consumo total de Tauri,
WebView, decodificador y proyecto en un equipo físico de 4 GB.

También se comprobó el rechazo seguro: una toma TV detrás del arco generó 63
candidatos y 62 huecos, pero ninguna ancla confirmada. El motor no dibujó una
cancha inventada. El nombre del archivo incluía `tactica`, pero la inspección
del cuadro demostró que esa clasificación era incorrecta.

La medición estática previa de cámara propia dispone de ocho cuadros: small-v2
detectó en promedio 9,9 puntos con coherencia 0,72 y W18 10,1 con coherencia
0,71. No se conserva localmente el video original de esa prueba, por lo que la
continuidad temporal de cámara propia sigue pendiente y no debe declararse
cubierta.

### Contrato de los futuros 40 puntos

`prueba-40-tareas.json` contiene **40 imágenes/tareas**, no 40 clases
geométricas. Los pesos instalados y su geometría siguen usando las 32
referencias verificadas del dataset. El manifiesto ya puede describir una
salida ONNX de 40 canales sin confundir el orden conocido, pero eso no significa
que interprete ocho semánticas nuevas. Para sustituir los pesos hacen falta,
juntos:

1. el nombre y la definición geométrica de cada una de las 40 referencias;
2. el orden exacto de los 40 canales usado al entrenar;
3. los ONNX small-v2 y W18 exportados;
4. sus SHA-256, normalización, tamaño de entrada y licencia/procedencia;
5. un examen reservado anotado con el mismo contrato.

Hasta disponer de esos artefactos no se inventan ocho puntos ni se renumeran
los 32 existentes: hacerlo produciría homografías aparentemente válidas pero
geométricamente falsas.
