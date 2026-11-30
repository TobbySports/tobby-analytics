# Cómo sigue Metrica Nexus a los jugadores · 28 de noviembre de 2026

Estudio a fondo del **seguimiento de jugadores** de Metrica Nexus 2.1.0 (Windows). Amplía la sección 3 de `estudio-tracking-calibracion-metrica-2026-11-27.md`.

**Fuentes y límite.** Es una caracterización de caja negra. Se usaron cuatro fuentes:

1. El código TypeScript reconstruido de la interfaz (`metrica-nexus-research/reconstructed`).
2. Los archivos de configuración en claro de `C:\Program Files\Metrica Nexus\resources\lib`.
3. Las tablas de importación y exportación de sus DLL.
4. Las cadenas de texto de sus DLL.

No se desensambló código nativo, no se abrieron los modelos cifrados y no se copia código. Cada afirmación lleva su grado de certeza:

- **[confirmado]**: se ve directamente en el código, la configuración o la tabla de símbolos.
- **[inferido]**: es la interpretación más probable de nombres y valores, sin haber visto el algoritmo.

---

## 1. Resumen

Nexus tiene **dos seguimientos distintos** que escriben el mismo archivo `.trk`:

| | Seguimiento asistido | Seguimiento automático (ATD) |
|---|---|---|
| Quién elige a los jugadores | El analista, con un clic por jugador | Nadie: sigue a todas las personas |
| Motor | `local-tracking.dll`: un **rastreador visual CSRT de OpenCV por jugador** [confirmado] | `metrica-dt.dll`: escenas → detector → apariencia → tracker [confirmado] |
| Detector | Ninguno | tiny-YOLOv3 416×416, una clase [confirmado] |
| Identidad | Un rastreador por caja; si se pierde, se pausa y pregunta | Kalman + asociación en dos pasadas + apariencia + unión de fragmentos hasta 10 s [confirmado por parámetros] |
| Equipos | El analista asigna | k-medoides sobre la apariencia [confirmado por símbolos] |
| Resolución | 540 p, 25 fps, zona de búsqueda 3× la caja [confirmado] | 25 fps; resolución interna no visible |
| Uso típico | 1–5 jugadores para una visualización táctica | Todo el equipo: líneas, distancias, superficies |

Los dos dejan que la app proyecte los pies al césped con la calibración de cancha. También dejan que la app calcule velocidades y suavice las trayectorias **después**, en TypeScript.

---

## 2. Seguimiento asistido (`local-tracking`)

### 2.1 Motor [confirmado]

La tabla de importación de `local-tracking.dll` muestra qué usa:

- **`cv::TrackerCSRT::create`**: un rastreador visual por correlación (CSRT, de `opencv_contrib`) por cada jugador.
- `cv::VideoCapture`, `cv::resize` y FFmpeg (`avformat_*`): **abre y decodifica el archivo por su cuenta**.

| Exportación | Para qué |
|---|---|
| `SetupTrackingVideo(ruta, cuadro, fps, alto, relleno)` | Prepara la lectura del video |
| `SetupTrackingFrames(Mat, …)` | Variante con cuadros entregados desde fuera (imágenes) |
| `AddOrUpdateTrack(id, x, y, w, h) → bool` | Crea o reinicia el rastreador de un jugador. Devuelve si pudo iniciarlo |
| `RemoveTrack`, `ClearTracks` | Quitar rastreadores |
| `StartTracking`, `StopTracking` | Ciclo en un hilo propio |
| `ProcessFrame(Mat, cuadro)` | Avanzar un cuadro |
| `GetTrackingData` | Las cajas del cuadro actual |

No usa detector ni red de apariencia. Cada jugador es un rastreador independiente que busca su propia apariencia en una ventana alrededor de la última posición (`paddingFactor = 3`).

### 2.2 Flujo desde la interfaz (`player-tracking.service.ts`, `local-tracking-live.class.ts`) [confirmado]

1. **Preparación.** El video se baja a **540 px de alto** (el ancho conserva la proporción) y se lee a **25 fps**.
2. **Clic.** El analista hace clic en un jugador. Si no dibuja caja, se usa una por defecto de 2 % del ancho y 7 % del alto, recortada a la imagen. La app guarda las cajas con el **ancla en los pies** (centro abajo) y se las pasa a la librería como esquina superior izquierda.
3. **Arranque.** El video se silencia y el tracker empieza a producir cuadros. La reproducción arranca cuando el tracker lleva un margen de cuadros de ventaja. Después se ajusta la velocidad entre 0,25× y 1× para ir siempre detrás del tracker.
4. **Por cada cuadro recibido**, con todos los cálculos en TypeScript:
   - guarda la caja en el `.trk`;
   - si hay calibración, convierte los pies a cancha con `transform2dTo3d` (rayo de la cámara al plano del césped) y guarda la posición;
   - recalcula la velocidad;
   - si faltaron cuadros entre dos respuestas, **interpola linealmente** la caja, la posición y la velocidad.
5. **Si un jugador se pierde o sale de la imagen**, no lo inventa:
   - borra ese cuadro;
   - deja que la reproducción llegue hasta ahí y **pausa** el seguimiento;
   - el analista corrige la caja con otro clic y continúa.

   Si se pierde ya en el primer cuadro, termina directamente.
6. **Al terminar**, suaviza el tramo seguido. Cada coordenada (x, y, ancho, alto, y aparte la posición en cancha) pasa por un suavizado de serie temporal con período 5 (`timeseries-analysis`). Los huecos se rellenan por interpolación lineal, y después se guarda.

**Lección:** el asistido es «rastreador visual + humano en el bucle». Es simple y robusto porque **se detiene cuando duda**, en vez de cambiar de jugador sin avisar.

---

## 3. Seguimiento automático, ATD (`metrica-dt`)

### 3.1 Arquitectura de módulos [confirmado por las tablas de símbolos]

`metrica-dt.dll` es un orquestador que carga cinco módulos, cada uno con su DLL, su configuración y su número de versión:

| Etapa | DLL | Firma de la función principal |
|---|---|---|
| Video | (FFmpeg + OpenCV) | `MediaConfig(ruta, fpsObjetivo, convertir, dosPasadas)` |
| Cortes de escena | `detection-scene.dll` | `HasChanged(Mat, cuadro) → bool` |
| Detección | `dnn.dll` | `Detect(Mat) → vector<DetectionBox>` |
| Apariencia | `appearance.dll` | `Compute(Mat, vector<DetectionBox>) → vector<AppearanceBox>` |
| Tracking | `tracking.dll` | `Track(Mat, detecciones, apariencias, Homography*, bool) → vector<TrackingBox>` |
| Unión final | `tracking.dll` | `Merge(uint)`, `GetDataTable()`, `GetTeamByTrack()` |

Cada etapa admite tres modos (`IsInputPrecomputed`, `WillExport`, `IsOutputBinary`/`IsOutputZipped`): calcular, leer un resultado ya calculado de un archivo, o exportar el suyo. Así pueden repetir solo el tracking sin volver a detectar, que es útil para ajustar parámetros. Nexus llama a `Start` con «calcular» en las cuatro etapas.

El orquestador también:

- **Normaliza el video antes de procesar** [confirmado por los mensajes]. Detecta video entrelazado (aplica `yadif`), errores, cabecera mal, fps o resolución por encima del máximo, y fps variable (lo pasa a constante). Recodifica con `libx264 ultrafast/fastdecode`. Esto explica el aviso de «convertir el video» de la interfaz.
- Escribe un **informe JSON** con la versión de cada módulo, sus configuraciones y los tiempos (`processing.init_time`, `start_time`, `end_time`), un video de depuración `-results.mp4` con las cajas dibujadas (`rectangle`, `putText`), y un `_interpolation.txt`.
- Admite pausa y avance cuadro a cuadro (`TogglePlay`, `NextFrame`, `IsPaused`): es su herramienta interna de depuración.

### 3.2 Llamada desde la interfaz [confirmado]

`Start` recibe 21 argumentos: ruta del video, **25 fps**, sin conversión, configuración de escenas, detección, apariencia y tracking, retornos de llamada, dispositivo, cuadros inicial, final y desplazamiento, y la ruta del `.trk`.

- **No pasa homografía.** La interfaz lanza en paralelo la calibración de cancha automática (`processAutomaticFieldTracking`) y espera a las dos.
- El tramo es la secuencia ±**10 s** (igual que la calibración).
- Prueba dispositivos en orden: GPU 0, GPU 1, CPU.
- Al terminar, la app relee el `.trk` y crea los tracks como «Track 1…N», agrupados por equipo (`team-0`, `team-1`…). **El último jugador de cada equipo se marca como portero** por defecto.
- Si ya había tracks, pide confirmación y los borra antes de rehacerlo.

### 3.3 Cortes de escena (`detection-scene.config`)

```
height=135  minThreshold=15.0  minTime=2.0  windowTime=0.4
```

- [confirmado] Importa solo `resize`, `cvtColor` y `split`: reduce el cuadro a 135 px de alto, cambia de espacio de color y separa los canales.
- [inferido] Compara la diferencia media por canal entre cuadros, como un detector de contenido en HSV. El umbral es 15, con al menos 2 s entre cortes y una ventana de 0,4 s.
- En un corte, el tracker cierra los tracks abiertos; no intenta continuar la identidad a través del corte con movimiento.

### 3.4 Detección (`player-detection.config`, `player-model.config`) [confirmado]

- tiny-YOLOv3 (Darknet): entrada 416×416, **una clase** («persona en cancha»), 2 cabezas, 6 anclas. Confianza mínima **0,2**, NMS 0,4.
- Las opciones `useSlidingWindow=false` y `widthDivFactorForSlidingWindowStep=1` muestran que tienen implementado un **mosaico por ventanas deslizantes**, pero está apagado.
- No distingue árbitro ni portero en el detector: eso viene después, por apariencia y equipos.

### 3.5 Apariencia (`appearance-onnx.config`: `siamese=yes`) [confirmado]

- Recorta cada caja detectada, la cambia de tamaño y de color (`resize`, `cvtColor`, `convertTo`) y la pasa por `appearance-model.onnx` (2,9 MB, cifrado) con ONNX Runtime.
- Devuelve un vector de rasgos por caja (`AppearanceBox`). Al ser una red siamesa, se entrenó para que dos recortes de la misma persona den vectores cercanos.
- El tamaño (2,9 MB) apunta a una red pequeña tipo MobileNet u OSNet ligera [inferido].

### 3.6 Tracker (`tracking.dll`, `player-tracking.config`)

**Lo que muestran los símbolos [confirmado]:**

- Clases internas `Tracklet`, `Detection`, `TrackInfoMerge`, `AffinityParams` y `TrackingParams`.
- Tres familias de funciones de afinidad (puntuación de parecido): tracklet↔detección (cuadro a cuadro), tracklet↔tracklet (unir fragmentos) y unión↔unión (fusiones sucesivas).
- `cv::perspectiveTransform`: con homografía, el tracker **convierte las posiciones a coordenadas de cancha** para medir distancias.
- `ccore::clst::kmedoids` y `kmeans_plus_plus`: el núcleo C++ de la librería de agrupamiento *pyclustering*, para los equipos.
- `Concurrency::parallel_for` (procesa en paralelo).
- `expf`, `log2f` y `sqrtf` (probabilidades y distancias).

**Los 43 parámetros, agrupados.** Todos los tiempos están en segundos, así que no dependen de los fps.

| Grupo | Parámetros (valor) | Lectura más probable [inferido salvo que se indique] |
|---|---|---|
| **Asociación cuadro a cuadro** | `highConfidenceThreshold` 0,5 · `highMatchingThreshold` 0,4 · `lowMatchingThreshold` 0,2 | Estilo ByteTrack. Primero se asocian las detecciones de confianza ≥ 0,5 exigiendo afinidad ≥ 0,4; después, las de confianza baja (0,2–0,5) con afinidad ≥ 0,2, solo para tracks que quedaron sin pareja. Así una detección débil (jugador tapado) continúa un track existente pero no crea uno nuevo |
| **Vida de un track** | `minTimeToMatch` 0,5 · `maxTimeToMatch` 1,0 · `minTimeToKeepTracks` 1,0 | Un track se confirma tras 0,5 s de asociaciones. Se sigue buscando su pareja hasta 1 s sin verlo. Al final se descartan los tracks de menos de 1 s (ruido, personas que cruzan) |
| **Confianza del track** | `confidenceDefaultValue` 0,25 · `confidenceAttenuation` 0,85 | Confianza inicial 0,25 que se multiplica por 0,85 en cada cuadro sin detección: a 25 fps, en 1 s cae a ~0,4 % de su valor |
| **Movimiento (Kalman)** | `kalmanFilterPositionWeight` 0,05 · `kalmanFilterVelocityWeight` 0,00625 · `maxTimeToComputeKalmanFilterMotion` 1,0 | Kalman de posición y velocidad. Los pesos son los ruidos de proceso, relativos al tamaño de la caja (la misma idea que el Kalman de SORT/ByteTrack: 1/20 y 1/160). Solo predice hasta 1 s sin observar |
| **Ruido adaptativo** | `detectorAccuracy` 1,2 · `varianceMotionFactor` 1,5 · `varianceDetectionFactor` 1,1 · `exponentialMovingAverageAlphaToComputeMotionVariance` 0,2 · `maxDetectionsToComputeMotionVarianceAverage` 5 | La incertidumbre se estima de los datos: una media móvil exponencial (α 0,2) de la varianza del movimiento sobre las últimas 5 detecciones, inflada ×1,5. A la detección se le da un error ×1,1–1,2. Un jugador que acelera abre su ventana de búsqueda; uno parado la cierra |
| **Oclusiones** | `occlusionBoxScaleFactor` 1,5 · `minIOUToOcclude` 0,02 | Si dos cajas se tocan (IoU ≥ 0,02), se consideran en oclusión y se agranda ×1,5 la zona donde se acepta la continuación. La apariencia no se actualiza en ese momento (ver abajo) |
| **Apariencia** | `minAppearanceAffinity` 0,4 · `minTimeDiffToUpdateAppearance` 0,12 · `maxTimeToUpdateAppearanceContinuously` 0,36 · `maxTimeToKeepAppearance` 2,0 · `maxIOUToUpdateAppearance` 1,0 | Por debajo de 0,4 de parecido no se une, aunque la posición encaje. La firma de cada jugador se refresca como mucho cada 0,12 s y, de forma continua, durante 0,36 s. Una firma se recuerda 2 s. El tope de IoU (1,0, sin efecto) dejaría no actualizar la firma cuando hay solape |
| **Grupos** | `maxTimeDiffToBeClose` 0,2 · `minTimeValidToBeGroup` 0,2 | Tracks que están juntos más de 0,2 s forman un «grupo» (melé, barrera, celebración) y se tratan con más cuidado |
| **Unión de fragmentos (offline)** | `maxTimeToLink` 10,0 · `maxOverlappingTimeToLink` 0,0 · `mergeableTracksPerTrackFactor` 1,5 · `mergeableTracksInTotalFactor` 3,0 · `absoluteLimitsFactor` 0,05 | Segunda pasada (`Merge`): un track que termina se puede unir a otro que empieza **hasta 10 s después**, sin solape en el tiempo. Se puntúa por apariencia, posición y velocidad compatibles. El número de candidatos se limita (1,5 por track, 3× en total). [Probable] 0,05 = 5 % del borde de la imagen: un track que muere en el borde salió de cuadro, lo que cambia cómo se une |
| **Interpolación y suavizado** | `maxTimeToInterpolate` 1,0 · `timeToSmooth` 0,44 | Los huecos de ≤ 1 s dentro de un track unido se rellenan. Después se suaviza con una ventana de 0,44 s (~11 cuadros a 25 fps) |
| **Equipos** | `nCenterSeeds` 2 · `appearanceThresholdInCenterSeeds` 0,5 · `minFeaturesInCenterSeeds` 4 · `timeToGatherClustering` 0,8 · `timeToUpdateClustering` 8,0 · `bufferMedoidsSize` 300 · `minNumberOfPlayerToUpdateMedoids` 3 · `minRatioValidFramesInClustering` 0,5 · `timeToValidateClusteringForInconsistency` 1e7 | Agrupa las firmas de apariencia en **2 semillas** (los dos equipos) con k-means++ como arranque y k-medoides. Junta 0,8 s de datos al principio y actualiza cada 8 s con un búfer de 300 firmas. Exige al menos 3 jugadores y 4 rasgos por semilla, y que la semilla sea coherente (≥ 0,5). Un track entra al voto si es válido en ≥ 50 % de sus cuadros. La revalidación por incoherencia está **desactivada** (1e7 s). El equipo de cada track es la mayoría de sus cuadros (`GetTeamByTrack`) |

### 3.7 Orden de ejecución por cuadro [inferido de las firmas y los parámetros]

```
Para cada cuadro del tramo (25 fps):
  1. Leer el cuadro (video ya normalizado).
  2. ¿Corte de escena? (cuadro a 135 px) → cerrar los tracks abiertos.
  3. Detectar personas (tiny-YOLOv3, confianza ≥ 0,2, NMS 0,4).
  4. Calcular la firma de apariencia de cada caja.
  5. Track(cuadro, detecciones, firmas, homografía o nada):
       a. Predecir cada track con Kalman (máx. 1 s sin ver).
       b. Pasada alta: detecciones ≥ 0,5 vs tracks; afinidad = posición/IoU
          × apariencia (≥ 0,4); asignación con umbral 0,4.
       c. Pasada baja: detecciones 0,2–0,5 vs tracks sin pareja; umbral 0,2.
       d. Oclusiones: zona ×1,5, no actualizar la firma.
       e. Detecciones fuertes sin pareja → track nuevo (sin confirmar).
       f. Tracks sin pareja → confianza ×0,85; se borran después de 1 s.
       g. Cada 8 s: actualizar los medoides de equipo.
Al terminar el tramo:
  6. Merge(): unir tracklets separados hasta 10 s (apariencia + movimiento).
  7. Descartar tracks < 1 s; interpolar huecos ≤ 1 s; suavizar 0,44 s.
  8. Equipo por track = voto de sus cuadros.
  9. Escribir el .trk (tabla cuadro × track).
```

**Es un tracker offline:** como procesa un tramo cerrado, puede unir fragmentos mirando el futuro (`Merge`). Por eso no es en vivo: el usuario espera a que termine y recibe identidades más estables.

### 3.8 Lo que sigue sin conocerse

1. La fórmula exacta de la afinidad (cómo combina IoU, distancia en cancha y apariencia) y el método de asignación: húngaro o voraz.
2. Si en 2.1.0 el tracker recibe homografía. `Start` no la pasa, pero `HomographyConfig` existe («Undefined homography module»). Lo más probable es que sigan en píxeles y conviertan a metros después.
3. La arquitectura y el tamaño de entrada de la red de apariencia.
4. Cómo separa árbitros y porteros. Con `nCenterSeeds = 2`, esos quedan como atípicos o dentro de un equipo. El lector de la app marca como portero al último jugador de cada equipo, que parece una etiqueta por defecto.
5. El tamaño real de los errores: no se midió Nexus en nuestros videos.

---

## 4. Archivo `.trk` (versión 12) [confirmado]

- Cabecera:
  - fps, ancho y alto;
  - `nTracks` (incluye el balón si existe);
  - `nTeams` y tracks por equipo, guardados ordenados por equipo;
  - banderas `hasVideoCoords`, `hasFieldCoords`, `hasBall`, `hasMappingIds`, `hasSpeeds`, `hasPossession`, `hasReviewNeeded`, `framesByRow`;
  - un bloque JSON libre (`dataInfo`).
- Datos en `float32`, por cuadro (filas) o por track (columnas):
  - caja `x, y, w, h` en píxeles (esquina superior izquierda);
  - posición en cancha (2 valores);
  - id de correspondencia;
  - velocidad;
  - una marca de **«revisar»** por cuadro;
  - posesión por cuadro.
- Valores especiales: `-200` = sin dato, `-100` = inválido.
- La marca **«revisar»** muestra que el formato permite que el tracker señale tramos dudosos para que el analista los revise.

**Velocidad [confirmado]:** la distancia media entre cuadros consecutivos en cancha (metros) dentro de **±1 s**, dividida por la duración de un cuadro (m/s). Se calcula en la app, no en el motor.

---

## 5. Qué significa para Tobby

### 5.1 Lo que conviene imitar (ideas, no código)

1. **Dos modos con un mismo formato:** el asistido (clic y seguir) y el automático (todos), sobre el mismo almacén de tracks con caja, metros, velocidad, equipo y marca de «revisar».
2. **Asistido = rastreador visual + pausa ante la duda.** Un CSRT por jugador ya está en `opencv_contrib` (Apache-2.0). Mejor aún, Tobby puede usar **nuestro detector** (D-FINE/YOLOX v6) y asociar al jugador elegido con la detección más cercana y parecida. Si no hay candidata clara, se pausa como Nexus.
3. **Automático = seguimiento por detección, offline, por tramos:**
   - cortes de escena;
   - detector propio (dos clases, que Nexus no tiene);
   - firma de apariencia;
   - asociación en dos pasadas (alta/baja confianza);
   - Kalman con ruido adaptativo;
   - unión offline de fragmentos hasta ~10 s;
   - descartar tracks cortos, interpolar huecos cortos y suavizar.

   Es ByteTrack + re-ID + unión de tracklets: todo son técnicas públicas.
4. **Parámetros en segundos**, no en cuadros, y en un archivo de configuración versionado. Tiene que poder volver a correrse el tracking sin volver a detectar (guardar detecciones y firmas por tramo).
5. **Equipos por apariencia agregada por track**, no por cuadro. Coincide con lo que ya medimos con `rol_partido.py`. Tobby puede ir más allá: detector de dos clases para el árbitro y 3 clics opcionales del usuario para fijar los colores.
6. **Normalizar el video** antes de procesar (entrelazado, fps variable): Tobby ya tiene FFmpeg en Rust.
7. **Informe por corrida** (versiones, parámetros, tiempos) y un video de depuración opcional: indispensable para medir.

### 5.2 Dónde Tobby puede hacerlo mejor

- **Mejor detector.** Nuestro D-FINE-S v6 da F1 ~92 en partidos no vistos, frente a un tiny-YOLOv3 a 416 px. En cámara táctica, los jugadores lejanos miden pocos píxeles a 416 px, y Nexus dejó el mosaico apagado. Nosotros ya lo tenemos (YOLOX en mosaico).
- **Seguir en metros cuando hay calibración.** Con la homografía por cuadro, el movimiento de la cámara deja de importar: un jugador quieto queda quieto en metros aunque la cámara gire. Nexus tiene el hueco (`Homography*`) pero en 2.1.0 no lo alimenta desde la interfaz. Sin calibración, basta con compensar el movimiento con flujo óptico entre cuadros.
- **Usar la marca «revisar»** de verdad: señalar uniones de baja confianza para que el usuario las confirme con un clic.

### 5.3 Cuidado con

- **Licencias.**
  - *pyclustering* (el k-medoides de Nexus): revisar su licencia antes de usarla. Un k-medoides es tan simple que conviene escribirlo.
  - Re-ID: no usar pesos entrenados con Market-1501/MSMT17 en un producto comercial sin revisar sus términos (muchos son solo para investigación). Una firma por color de camiseta, o una red propia entrenada con nuestros recortes, evita el problema.
- **4 GB de RAM.** Nexus recorre el tramo en un hilo nativo y escribe directo a disco. En Tobby: Rust + ONNX Runtime, tramo a tramo, sin pasar cuadros por IPC.

### 5.4 Plan de prototipo propuesto (Python, antes de llevarlo a Rust)

| Paso | Qué | Cómo se mide |
|---|---|---|
| 1 | Anotar identidades en 2–3 clips de 20–30 s (táctica y TV) en Label Studio, con un id por jugador | Verdad para medir |
| 2 | Detecciones v6 a 25 fps guardadas por clip | — |
| 3 | Tracker base: Kalman + asociación en dos pasadas (sin apariencia) | **IDF1, HOTA**, cambios de identidad (IDSW) |
| 4 | Añadir una firma de apariencia barata (histograma de color de la camiseta) y la unión offline ≤ 10 s | Lo mismo; cuánto bajan los IDSW |
| 5 | Posiciones en metros con la calibración (cuando la tengas) y seguimiento en cancha | Lo mismo + error en metros |
| 6 | Equipos por track (k-medoides de la firma) + árbitro por la clase del detector | Exactitud de equipo por track |
| 7 | Tiempo y RAM en la laptop de referencia | ms/cuadro, MB |

Con esos números se decide si hace falta una red de re-ID propia o si basta con el color.
