# Revisión de los siete riesgos de sincronización y estado

Actualización posterior del mismo día: se incorporó `LatestRead` durante la auditoría ampliada y las dos regresiones S7-01 ahora pasan. Ese hallazgo queda corregido para los casos reproducidos. Se conserva abajo la evidencia histórica. Los nuevos problemas de borrado y recursos se documentan en [la auditoría ampliada](auditoria-ampliada-2026-12-30.md).

Revisión del 30 de diciembre de 2026 sobre la carpeta de trabajo, con HEAD `ad57925`. Alcance: código frontend, rutas nativas relevantes y pruebas dirigidas. No se ejecutaron detecciones, calibraciones, exportaciones ni pruebas visuales nuevas. Las mediciones del informe `cobertura-2026-12-29.md` son antecedentes, no mediciones repetidas en esta revisión.

## Resultado

La lista anterior no debe tratarse como siete funcionalidades ausentes. Hay correcciones concretas para los siete temas y las pruebas existentes seleccionadas pasan. Sin embargo, operaciones simultáneas e invalidación de caché no están cerradas completamente: se reprodujo una carrera en las lecturas de calibración del mismo medio.

| Punto | Evidencia del código actual | Estado de esta revisión | Pendiente real |
|---|---|---|---|
| Tiempos y sincronización | `webcodecs-frame-source.ts` selecciona el último PTS anterior al límite con holgura de 800 µs; `VideoImages` distingue imágenes repetidas y cortes; `fieldCalibrationTimestamp` evita sumar dos veces el inicio | Correcciones presentes; pruebas seleccionadas correctas. La validación visual anterior a 29,97/30/50/60 y variable está documentada, no repetida aquí | Partido real de 60 FPS según cobertura anterior; no se ha encontrado un nuevo desfase en esta revisión |
| Coordenadas y escalado | `display-scale.ts`, `RenderEngine` y `canvas-input.controller.ts` separan tamaño físico, tamaño CSS y selección mediante cámara. Pruebas de escala y clic sobre un canvas con tamaños diferentes | Implementado y probado con GPU simulada. No hay un nuevo fallo confirmado | Dos monitores físicos con escalas distintas; es validación, no rediseño pendiente |
| Operaciones simultáneas | `OpenCopies` identifica resultados por carpeta y medio; calibración y detección conservan el destino original; `sourceOf` y `playerOf` aíslan la exportación de la copia activa | El cruce entre copias está corregido y sus pruebas pasan. Queda el hallazgo S7-01 dentro de una misma copia | Invalidar lecturas anteriores cuando una nueva operación modifica o elimina la calibración |
| Invalidación de caché | Superficie incorpora ruta, fecha y desplazamiento en la clave; descarta cargas de claves retiradas. `MediaSourceService` revisa imágenes al recuperar el foco y el reproductor recarga las afectadas | Las correcciones de imágenes y superficies existen. No deben rehacerse. Calibración conserva una carrera de publicación, S7-01 | Resolver S7-01. Comprobar botón con imagen en Codificación, pendiente visual ya documentado |
| Integridad de referencias | El organizador elimina anotaciones y codificación asociadas al borrar secuencias; el editor gestiona hijos y selección al deshacer. Los dibujos dependientes se ocultan cuando no hay datos disponibles | Las rutas revisadas y sus pruebas no revelaron una referencia rota nueva. No equivale a validar cualquier proyecto corrupto | Comprobar desaparición física de un vídeo en uso. El recuento anterior de 146 dibujos sin referencias rotas no se volvió a ejecutar |
| Unidades y precisión | `TimeCode` centraliza cuadros/milisegundos; utilidades convierten PTS; factores de velocidad/distancia centralizados. Pruebas de variables físicas y medidas de cancha | Sin un error nuevo identificado en las conversiones revisadas | No se propone rehacer este bloque. No se ha realizado una demostración exhaustiva de todas las combinaciones numéricas |
| Límites de los clips y dibujos | `snapToFrame` trunca el tiempo del cuadro igual que el reproductor; `isShownAt` usa intervalos inclusivos; el corte termina la mitad izquierda en `at - 1` | Pruebas de 25, 29,97, 30, 50, 59,94 y 60 FPS correctas. Corregidos los casos conocidos de cuadro tardío y doble dibujo en el corte | Validación visual sobre partido real a 30/60 FPS, ya pendiente en cobertura anterior |

## S7-01 — una lectura antigua puede restablecer una calibración obsoleta

Prioridad alta. Confirmado mediante dos pruebas de servicio con respuestas de lectura controladas, sin modelos ni vídeo. No se ha reproducido visualmente ni medido su frecuencia en el equipo.

Ubicación: `frontend/src/app/core/services/field-tracking.service.ts`, `_load` (líneas 188–201) y `remove` (210–217).

`_load` espera a `queue.read(path)` y publica el resultado sin comprobar si otra lectura o una eliminación lo invalidó durante la espera. `remove` limpia el resultado actual, pero no invalida las lecturas ya pendientes.

### Reproducciones

1. Comienza una lectura A. Antes de que termine, se elimina la calibración. Al resolver A, `result('m')` vuelve a contener la calibración anterior. Esperado: `null`.
2. Comienza una lectura A y después B. B termina con datos nuevos. A termina después con datos anteriores. `result('m')` queda con los datos anteriores. Esperado: conservar los nuevos.

Ambas pruebas fallaron por esas aserciones, no por problemas de compilación o inicialización. La segunda representa una lectura antigua terminada después de una recarga reciente; no se ejecutó una corrección manual real para provocarla.

El efecto confirmado está en memoria. Estas pruebas no demuestran que se vuelva a escribir el archivo eliminado en disco. Tampoco significan que haya vuelto el cruce de resultados entre carpetas, que tiene una protección distinta y pruebas correctas.

### Corrección necesaria

Asignar una generación por clave completa de carpeta y medio. Solo la lectura vigente puede publicar. Eliminar, sustituir o corregir debe invalidar las lecturas anteriores antes de esperar al disco. Revisar también el resultado devuelto a quienes esperan una lectura invalidada. Incorporar los dos casos como regresión y comprobar eliminar/recalibrar con una lectura en curso.

No se modificó la lógica de producción en esta auditoría. El reproducer se conserva en `tools/auditoria-siete-puntos/audit-calibration-race.spec.ts` (hoy, con los fallos corregidos, en `frontend/src/app/core/services/field-tracking-reads.spec.ts`), fuera del descubrimiento automático de pruebas, para no introducir dos fallos esperados en la suite habitual.

## Pruebas efectuadas

- Primer lote: 161 pruebas correctas en 14 archivos, Angular + Vitest, un trabajador. Incluye tiempos, ajuste a cuadro, escala, clic, calibración, copias de tracking, imágenes, superficies, referencias y línea de tiempo.
- Segundo lote: 132 pruebas correctas en cuatro archivos distintos (`webcodecs.spec.ts`, `playback.spec.ts`, `annotation-editor.spec.ts`, `organizer.service.spec.ts`). Total de pruebas existentes ejecutadas: 293 correctas en 18 archivos; no se ejecutó toda la suite.
- Reproducer S7-01: dos pruebas ejecutadas, dos fallos que confirman las carreras descritas.
- Las pruebas usan dobles de IPC, archivos o GPU donde corresponde. No certifican por sí solas Windows multimonitor, controladores gráficos ni todos los formatos de vídeo.

## Qué se retira de la lista genérica de pendientes

No volver a pedir como trabajo desde cero el aislamiento entre copias, la renovación de imágenes, la limpieza de superficies, el ajuste de los bordes a cuadro, las conversiones de unidades ni la separación CSS/píxeles físicos. Ya tienen implementación y evidencia. Las comprobaciones físicas que faltan deben conservarse como validación específica, no como funcionalidades sin construir.
