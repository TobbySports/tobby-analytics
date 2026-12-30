# Qué está hecho y qué está probado en Tobby

Estado al 29 de diciembre de 2026. Sustituye los «Hecho» sueltos de los informes anteriores.

**Cómo leer las columnas**

- **Programado:** el código existe en la carpeta de trabajo. No dice nada de si funciona.
- **Prueba automática:** hay pruebas que lo cubren. «Parcial»: solo una parte.
- **En la app:** alguien lo usó en Tobby con un proyecto, o se midió con el motor real sobre video real. Se indica dónde.
- **Falta:** lo que nadie ha comprobado.

Fuentes: `auditoria-estatica-b1-2026-12-28.md` (A), `cierre-bloques-estabilidad-exportacion-2026-12-29.md` (C) y las medidas de esta revisión (M).

| Área | Programado | Prueba automática | En la app | Falta |
|---|---|---|---|---|
| Guardado y reintento | Sí | Sí, también disco lleno y proyecto de solo lectura | Sí: base bloqueada y cierre forzado (A, C) | Llenar un disco de verdad con Tobby abierto |
| Archivo del proyecto (`.tobbyworkspace`) | Sí: se escribe aparte y se cambia de golpe. Antes se vaciaba primero y un disco lleno lo dejaba cortado | Sí | No | Recompilar Tobby y crear, renombrar y abrir un proyecto |
| Cambios que siguen en memoria al cerrar de golpe | Se escriben al terminar cada acción, sin espera | Parcial | 30 eventos seguidos en el simulador: al acabar faltaba uno, escrito 0,1 s después (M) | Repetirlo en Tobby. Un gesto a medias se pierde |
| Cierre con trabajos activos | Sí: avisa qué está en marcha y, si se acepta, lo detiene. Antes cerraba sin preguntar y dejaba un video cortado con el nombre definitivo | Sí | Sí, con una exportación: seguir la mantiene; detener no deja archivo (M) | Probarlo con una captura en vivo, una detección y una calibración |
| Exportación normal | Sí | Sí | Sí: *Recording 9*, 1.691 cuadros iguales a la versión anterior (M) | Clips largos |
| Exportación rápida («Motor rápido», apagada de fábrica) | Sí | Sí | 73 de 76 visualizaciones sin diferencia visible, en AMD (A) | NVIDIA e Intel: hacen falta esos equipos |
| Exportación de más de 3 minutos | Corregida | Sí | Sí: de unos 190 s a 50 s (A). Venía de cancelar una detección | Nada conocido |
| Superficie | Sí. Admite archivos de hasta 512 MB; antes no leía más de 24 | Sí, con un archivo de 30 MB | Los mismos cuadros iguales en reproductor, normal y rápida, en *Recording 6* (M) | Una superficie de un partido entero |
| Perspectiva y oclusión | Sí | Parcial | Zona 14 y Enlace + Anillo en *Recording 9*: siguen la cancha con la cámara en movimiento y los jugadores quedan delante, igual en los tres (M) | Televisión con zoom fuerte y pérdida de calibración |
| Dibujos compuestos | Sí | Sí | Enlace + Anillo en *Recording 9*. Los textos viejos de «Distancia» ya duran lo que su línea, y uno recortado a propósito se respeta (simulador, M) | Entradas y salidas de cada tipo |
| Línea de tiempo: elegir, mover y recortar varios | Sí | Sí | Sí, con ratón y teclado (A). Las piezas de un grupo se acomodan mientras se recorta (simulador, M) | Eventos de código; ver el recorte de grupos en Tobby |
| Jugadores: pies en los cruces | Sí | Sí | Medido en 5 clips (M) | Confirmarlo en Tobby volviendo a detectar |
| Jugadores: número que pasa a un rival | Sí | Sí | Medido en 5 clips: 3 de 5 corregidos (M) | Nacional por televisión, portero, árbitro y compañeros |
| Calibración: alineación | Sí | Sí | 15 clips de 13 partidos, media 0,22 px (M) | Puntos marcados a mano, independientes de la pintura |
| Calibraciones antiguas | Sí: la pista avisa y un clic las rehace. Antes se usaban sin decirlo | Sí | Sí, en una copia de *Recording 6* (M) | *Recording 6* y *VideoCut 10* del proyecto real siguen con la del 30 de noviembre |
| Calibración: movimiento | Sí | Parcial | 15 clips (M) | Salto en Colombia Sub-17, segundos 9,9 a 10,5. Se probó un arreglo el 29 de diciembre, no mejoró y se retiró |
| Calibración: después de un corte | Sí | Parcial | 7 de 7 planos abiertos, desde la primera imagen (M) | Fundidos lentos |
| Rendimiento | Sí | Parcial | Reposo, reproducción y exportación (A). Doce cambios de proyecto: de 949 a 869 MB, sin fuga (M) | Proyectos grandes, sesiones largas y equipo de 4 GB |
| Presentación | Sí | Parcial | Una pantalla: 46 cuadros por segundo sin retrasos, cambio de clips, pantalla completa ocho veces, dibujos temporales y cuatro aperturas sin acumular memoria (M) | Segunda pantalla real |
| Interfaz | Sí | Sí | 1280×672 y 900×560 (A) | Táctil real, «Paneles libres» y captura con cámara |
| Codificación | Sí | Sí | Simulador, con 3.001 eventos: buscar, elegir y editar en menos de 0,2 s; marcar uno, unos 25 ms. Alejar la línea de tiempo llega a 0,25 s por cuadro (M) | Uso en Tobby |
| Instalador | Configurado | No | No | Generarlo, instalarlo en un equipo limpio y probarlo |

## Pruebas automáticas del 29 de diciembre

- **Interfaz, todas:** 1.269 de 1.269 correctas, en 127 archivos, con todos los cambios del día. Las 15 que fallaban el 28 de diciembre estaban desactualizadas; ninguna escondía un fallo.
- **Rust, todas:** 284 correctas: 20 de la base del proyecto, 135 del motor y 129 de la aplicación. Se omiten 9, que necesitan un video, un modelo o una cámara.

## Antes de entregar un instalador

1. **Guardar el trabajo en git.** Hay más de 360 archivos sin guardar desde el 24 de diciembre: hoy no se puede reconstruir la versión que se entregue.
2. **Cambiar el identificador `com.tauri.dev`**, que es el de ejemplo. Los ajustes viven en esa carpeta: cambiarlo exige trasladarlos.
3. **Reentrenar el detector de jugadores** con datos aptos para vender. El actual usa imágenes que no lo permiten.
4. **Revisar la licencia de FFmpeg:** el que se incluye está compilado con GPL v3, que pone condiciones al distribuirlo.
5. Probarlo en un equipo sin herramientas de desarrollo.
