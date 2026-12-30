# Avances de estabilidad y exportación

## Cambios

- Registro de operaciones antes de escribir el proyecto, respaldado por el almacenamiento local de Tobby. Se recupera al abrir la misma ruta y el mismo identificador de proyecto. Las operaciones se serializan y son idempotentes. Una interrupción después de escribir SQLite y antes de retirar el registro permite repetir la operación.
- Los respaldos de preferencias excluyen estos registros. Restaurar preferencias conserva los registros pendientes de esta instalación.
- Los fallos desconocidos conservan las operaciones para reintento. Los registros incompatibles se apartan conservando una copia y se avisa al abrir. El mensaje de cierre explica el intento de recuperación.
- La exportación incorpora una última alternativa de composición habitual y codificación por CPU si falla también la composición rápida por CPU.
- El tiempo mostrado de exportación incluye los intentos fallidos anteriores. Antes se medía únicamente el intento exitoso. Esto no demuestra por sí solo la causa de la exportación excepcional de tres minutos.
- La exportación espera las lecturas de Superficie solicitadas por el cuadro antes de capturarlo. Un archivo fallido o una espera superior a 15 segundos interrumpe con error. Se repite la actualización del cuadro tras cargar los datos.
- La lectura SRF rechaza dimensiones, FPS, versión y límites inválidos. Las celdas NaN o infinitas se convierten en celdas sin dato.
- Una tarea de tracking cancelada al recibir su turno ya no obtiene permiso para comenzar.

## Verificación efectuada

Pruebas seleccionadas, con un trabajador. No se volvió a ejecutar el catálogo completo ni una exportación larga.

- Angular con su entorno de pruebas inicializado, línea de tiempo, Superficie y cesión de recursos, 70 pruebas correctas en esa ejecución.
- Angular, guardado, recuperación, Superficie y alternativas de exportación, 51 pruebas correctas en una ejecución posterior.
- Espera de Superficie para exportación, 3 pruebas correctas.
- Registro de recuperación actualizado, 9 pruebas correctas.
- Rust core-db, almacenamiento local y respaldo, 4 pruebas correctas. Construcción dirigida de unas 19 segundos.
- Cola de análisis compilada de forma aislada con rustc, 2 pruebas correctas.

Los conteos se solapan y no deben sumarse como casos independientes. Dos fallos iniciales fueron causados por ejecutar pruebas de TestBed directamente con Vitest sin inicializar Angular. Con el entorno correcto pasaron.

## Límites que siguen abiertos

- La recuperación protege las operaciones que alcanzaron el registro local. No garantiza conservar cambios que seguían exclusivamente en memoria ni sobrevivir a daños físicos del disco. El modo SQLite actual no se cambió a FULL. Falta una prueba real de terminación de proceso con la app actualizada.
- El registro añade escrituras y llamadas IPC. No se midió su coste en proyectos grandes. No se debe afirmar que es gratuito.
- Las pruebas de Superficie usan datos controlados y GPU simulada. Aún falta comparar un archivo de superficie real en reproductor y exportación con la GPU del equipo.
- La nueva alternativa de exportación está comprobada por pruebas de selección, sin provocar fallos físicos de controladores.
- NVIDIA e Intel requieren equipos reales. No se validaron en esta pasada.
- La actualización de componentes internos de un grupo durante su recorte y el clic ocasional en un hueco de la línea de tiempo siguen requiriendo reproducción visual. Las pruebas seleccionadas no demuestran que esos incidentes hayan desaparecido.
- No se generó un instalador ni se recompiló toda la aplicación de escritorio. No se puede asumir que un ejecutable abierto previamente incluya estos cambios.

Los cambios anteriores ya implementados de liberación de memoria, reducción de actividad fuera de tiempo y cola por tipo siguen presentes. Este documento complementa la auditoría B1 y no marca los bloques completos como certificados.
