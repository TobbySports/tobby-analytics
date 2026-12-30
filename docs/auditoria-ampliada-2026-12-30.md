# Auditoría ampliada — borrado, recursos y exportación

30 de diciembre de 2026. Revisión sobre código en movimiento; al finalizar, HEAD `f09ce75`, con cambios locales adicionales. No se cambió lógica de producción ni se tocaron proyectos del usuario. Se revisaron rutas de recuperación, borrado de análisis, carga asíncrona, recursos de dibujo, espera de exportación, finalización de procesos y validación de superficies. No es una certificación exhaustiva de todos los archivos del repositorio.

## Hallazgos reproducidos

### A2-01 — errores de borrado silenciados

Prioridad alta. Afecta a `FieldTrackingService.remove` y `AutomatedTrackingDataService.remove`.

- Archivos: `frontend/src/app/core/services/field-tracking.service.ts` (209–220), `automated-tracking-data.service.ts` (610–620).
- Ambos convierten errores de `remove_path` en éxito con `catch(() => undefined)` y limpian el resultado en memoria.
- Reproducción: simular `Access denied` al borrar. Ambos métodos resuelven normalmente en lugar de informar del fallo. Dos pruebas fallidas por esa aserción.
- Consecuencia: el llamador no sabe que el archivo no se borró; los datos pueden volver al cargarlo. El servicio nativo ya tolera un archivo inexistente, así que no hace falta ocultar cualquier error para conseguir un borrado idempotente.
- Corrección propuesta: propagar errores reales, conservar un estado coherente y explicar qué archivo no se pudo eliminar. Si hay varios archivos, informar los fallos parciales. Probar archivo inexistente como éxito y permiso denegado como error.

### A2-02 — un tramo pendiente reconstruye el tracking borrado

Prioridad alta. Distinto de una lectura antigua publicada tarde.

- Archivo: `automated-tracking-data.service.ts`, `remove` y `_mergePendingSegment` (456–470).
- `remove` elimina el resultado principal y `.nuevo.json`, pero no el archivo devuelto por `segmentPath`.
- Reproducción con almacenamiento simulado: dejar resultado principal y tramo pendiente, ejecutar `remove`, verificar que el principal desapareció y luego ejecutar `load`. El principal vuelve a escribirse a partir del tramo. La prueba falla porque el archivo existe otra vez.
- Escenario: queda un resultado de procesamiento parcial sin aplicar, por ejemplo después de una interrupción. El usuario borra el tracking y espera que permanezca borrado.
- Corrección propuesta: definir un borrado completo de los resultados pendientes, impedir que un trabajo todavía activo vuelva a escribirlos y revisar el estado de trabajos/segmentos. No borrar archivos ajenos al medio. Probar también reabrir después de borrar.

### A2-03 — imagen fallida declarada lista para exportar

Prioridad alta para fidelidad de exportación.

- Archivo: `rendering/media/image.renderers.ts`, `ImagePlane.setPath` (40–79), `SlideRenderer.setImagePath` y `markResourcesAsReady` (136–153).
- `ImagePlane` captura el fallo de carga, escribe un aviso en consola y llama a `onReady` aunque no haya textura. La diapositiva marca sus recursos listos.
- Reproducción: cargador de textura rechaza con `Archivo ausente`. La imagen queda invisible y `areResourcesReady` resulta `true`. Una prueba falla por este estado incorrecto.
- El exportador comprueba precisamente ese indicador (`export-frame-renderer.ts:503`). Además, cuando la espera de imágenes supera 5 s, continúa y desactiva las esperas posteriores (`579–588`). Esto se confirmó por lectura, no mediante una exportación real nueva.
- Alcance demostrado: estado de recursos incorrecto del renderer, con GPU simulada. No se generó un vídeo para este caso en esta sesión.
- Corrección propuesta: distinguir carga correcta, fallo y carga pendiente. Exportar debe explicar el recurso ausente y fallar, o exigir una decisión explícita para omitirlo. No basta con dejar `ready=false`, porque el timeout actual también continúa.

## Riesgo estático adicional, pendiente de prueba visual

### A2-04 — límites iguales en Superficie

`surface.renderer.ts:73` calcula `(v - lo) / (hi - lo)` sin proteger `hi == lo`. Los dos controles permiten valores 0–1 independientes (`element-settings.data.ts:11505–11528`), y los uniforms reciben esos valores sin normalizar. También el ancho neutral cero hace coincidir los extremos en una llamada a `inverseLerp`.

La ruta contiene una división por cero para valores permitidos. No se comprobó su efecto con GPU real, por lo que no se afirma si produce transparencia, saturación u otro artefacto. Debe definirse el comportamiento del intervalo degenerado y probar sus extremos. No se agrega a los tres fallos reproducidos anteriores.

## Corrección anterior comprobada y retirada de pendientes

S7-01, lecturas de calibración fuera de orden: durante la revisión se incorporó `LatestRead` a calibración y jugadores. Se repitieron las dos pruebas del informe anterior y ahora pasan. Otra prueba de lectura de jugadores terminada después de borrar también pasa. Esta protección no resuelve A2-01 ni A2-02: una cosa es publicar lecturas y otra borrar archivos o impedir reconstrucciones posteriores.

## Ejecuciones y alcance

- Primera ejecución: cuatro pruebas dirigidas, tres fallos y una correcta.
- Ejecución final: siete pruebas, cuatro fallos y tres correctas. Los cuatro fallos corresponden a tres mecanismos (dos cubren A2-01).
- No sumar ambas ejecuciones como casos independientes. No se volvió a ejecutar toda la suite.
- Angular y Vitest con un trabajador; sin modelos, detección, calibración, exportaciones largas ni UI automatizada.
- Los errores de disco se simularon en IPC; el tramo pendiente se reprodujo en un almacén en memoria; la imagen ausente con un cargador que rechaza. Son pruebas de código de producción con entradas controladas, no pruebas físicas de disco ni GPU.
- Las pruebas se archivaron fuera del descubrimiento habitual en `tools/auditoria-ampliada/audit-delete-state.spec.ts` (hoy, con los fallos corregidos, en `frontend/src/app/core/services/silent-failures.spec.ts`). No se dejaron fallos deliberados en la suite de frontend.

## Orden de corrección recomendado

1. Borrado coherente de análisis: A2-01 y A2-02, con reintento y trabajos en curso.
2. Estado explícito de error de recursos y política de exportación: A2-03.
3. Intervalos degenerados de Superficie: A2-04, con prueba visual.

Siguen fuera de esta pasada la revisión integral de captura/live, móvil, codecs/controladores físicos, todos los importadores y todas las rutas del motor de tracking. No se concluye que estén libres de errores.
