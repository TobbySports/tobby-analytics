# Qué está hecho y qué está probado en Tobby

Última revisión: [auditoría ampliada del 30 de diciembre](auditoria-ampliada-2026-12-30.md). S7-01 ya pasa sus regresiones con `LatestRead`; siguen abiertos los hallazgos nuevos A2-01 a A2-03 de borrado y recursos. La nota posterior sobre S7-01 abierto representa la primera revisión del día, no su estado final.

Después de esa auditoría, el mismo 30 de diciembre, se corrigieron S7-01 y A2-01 a A2-03, con pruebas en `field-tracking-reads.spec.ts`, `automated-tracking-data.spec.ts` y `silent-failures.spec.ts`. A2-01 a A2-03 se comprobaron además en Tobby, con una copia de un proyecto: archivo bloqueado, tramo a medias y exportación normal y rápida sin una imagen. S7-01 solo tiene pruebas automáticas. Siguen abiertos A2-04 (límites iguales en Superficie) y que la exportación no avisa si el archivo de jugadores o de cancha está dañado.

Estado al 29 de diciembre de 2026. Sustituye los «Hecho» sueltos de los informes anteriores.

Actualización del 30 de diciembre: la [auditoría de siete puntos](auditoria-siete-puntos-2026-12-30.md) confirma las correcciones revisadas con 293 pruebas existentes correctas, pero reproduce dos carreras de lectura de calibración del mismo medio (S7-01). El aislamiento entre copias sigue cubierto; no implica que todas las operaciones simultáneas ni toda invalidación de calibración estén cerradas. Véanse allí el alcance, reproducer y validaciones físicas pendientes.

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
| Exportación rápida («Motor rápido», apagada de fábrica) | Sí | Sí | 73 de 76 visualizaciones sin diferencia visible, en AMD (A). Con zonas de media cancha a 1080p era mucho más lenta que la normal: 20 s de televisión bajaron de 153 a 49 s (la normal, 44); en el tramo más cargado, 3 s de video, de 73 a 27 s (la normal, 11). Misma imagen (M) | Con dibujos muy grandes conviene la normal. NVIDIA e Intel: hacen falta esos equipos |
| Exportación de más de 3 minutos | Corregida | Sí | Sí: de unos 190 s a 50 s (A). Venía de cancelar una detección | Nada conocido |
| Superficie | Sí. Admite archivos de hasta 512 MB; antes no leía más de 24 | Sí, con un archivo de 30 MB | Los mismos cuadros iguales en reproductor, normal y rápida, en *Recording 6* (M) | Una superficie de un partido entero |
| Perspectiva y oclusión | Sí | Parcial | Zona 14 y Enlace + Anillo en *Recording 9*: siguen la cancha con la cámara en movimiento y los jugadores quedan delante, igual en los tres (M). Televisión (Real Madrid–Villarreal, 20 s con dos cortes y 15 s sin cancha): Zona 14, Tercios y Círculo siguen la cancha, se esconden en los planos cerrados y vuelven a su sitio, en el reproductor y en las dos exportaciones (M) | Un acercamiento fuerte dentro del mismo plano |
| Dibujos compuestos | Sí | Sí | Enlace + Anillo en *Recording 9*. Los textos viejos de «Distancia» ya duran lo que su línea, y uno recortado a propósito se respeta (simulador, M). Entrada, centro y salida de 74 de las 76 visualizaciones en *Recording 9*: ninguna deja restos al terminar (M). «Nueva Imagen…» y Superficie, con archivos de prueba: también aparecen y se van en medio segundo (simulador, M) | Repetir esas dos en Tobby |
| Línea de tiempo: elegir, mover y recortar varios | Sí | Sí | Sí, con ratón y teclado (A). Las piezas de un grupo se acomodan mientras se recorta, se guardan y un deshacer las devuelve (M) | Eventos de código |
| Imágenes reemplazadas en el disco | Sí. Con el mismo nombre seguía saliendo la vieja; ahora se renueva al volver a la ventana | Sí | Un logo reemplazado: cambia en el video y en las dos exportaciones (M) | Un botón con imagen en Codificación |
| Exportación rápida con una imagen como único dibujo | Corregida: salía un cuadro blanco | Sí | Igual que la normal desde el primer cuadro (M) | NVIDIA e Intel |
| Lectura de videos con el equipo muy cargado | Corregida: 3 de cada 700 veces un video bueno se daba por incompleto | Sí | No | Importar con el equipo cargado |
| Cambiar de proyecto con un análisis en marcha | Corregido: con dos copias del mismo proyecto, el resultado aparecía en la que no era | Sí: detección, calibración y exportación | Detección empezada en una copia, con la otra abierta a mitad: se guarda y se ve solo en la suya (M) | Calibrar y exportar así, en Tobby |
| Convertir o recortar un video y cerrar el proyecto antes | Corregido: decía que estaba listo y el proyecto seguía con el viejo. Ahora avisa | Sí | No | Verlo en Tobby |
| Tiempos: el cuadro que se ve en pausa | Corregido: a 30, 60 y FPS variable el reproductor enseñaba el cuadro anterior en muchos casos (entre el 15 y el 96 %). A 25 y 50, nunca | Sí, siete velocidades | Medido en el mismo motor de navegador, cuadro a cuadro contra el filtro de la exportación: cero diferencias. En Tobby, con el número de cuadro escrito en el video (30, 29,97, 60, variable y 50): pantalla y las dos exportaciones, iguales. Con un partido real de 29,97: el video presenta el cuadro pedido (M) | Un partido real de 60 |
| Coordenadas: zoom, ventana, pantalla completa y escala de Windows | Sin fallos | Parcial | Simulador, cinco proporciones de video y nueve pantallas: el dibujo y el clic se desvían como mucho un píxel o poco más, de redondeo (M) | Dos monitores con escalas distintas |
| Unidades | Sin fallos | Parcial | Repasadas a mano las conversiones de segundos, milisegundos, metros, yardas, km/h y mph | Nada conocido |
| Dibujos cuando se borra su grupo, secuencia, calibración o jugadores | Sin fallos: se borran con él o se ocultan. Los avisos nombran ahora los que dejarán de verse | Sí, los avisos | Simulador, y 146 dibujos de un proyecto real sin ninguna referencia rota (M) | Un video que desaparece del disco |
| Límites de los dibujos | Sí. Al cortar uno, las dos mitades se veían a la vez en ese cuadro; a 30 y 60 cuadros por segundo podía entrar un cuadro tarde | Sí, a 25, 29,97, 30, 50, 59,94 y 60 | *Recording 9*: aparece y desaparece en el mismo cuadro en el reproductor, la exportación normal y la rápida, y el corte no se nota (M) | Un partido real de 30 o 60 |
| Jugadores: pies en los cruces | Sí | Sí | Medido en 5 clips (M) | Confirmarlo en Tobby volviendo a detectar |
| Jugadores: número que pasa a un rival | Sí | Sí | Medido en 5 clips: 3 de 5 corregidos (M) | Nacional por televisión, portero, árbitro y compañeros |
| Volver a detectar conserva los números | Sí. Antes los números cambiaban y los dibujos pasaban a seguir a otro | Sí | *Recording 6*: de 24 jugadores, 23 siguen siendo el mismo (antes, 9). *VideoCut 10*: 24 de 24 (antes, 12). *Recording 9*: 25 de 25. El botón, en Tobby con el detector real y una copia de *Recording 6*: 23 de 24, y los dos anillos siguen a los mismos (M) | Borrar los jugadores y detectar de cero sí numera de nuevo |
| Calibración: alineación | Sí | Sí | 15 clips de 13 partidos, media 0,22 px (M) | Puntos marcados a mano, independientes de la pintura |
| Calibraciones antiguas | Sí: la pista avisa y un clic las rehace. Antes se usaban sin decirlo | Sí | Sí, en una copia de *Recording 6* (M) | *Recording 6* y *VideoCut 10* del proyecto real siguen con la del 30 de noviembre |
| Calibración: movimiento | Sí | Parcial | 15 clips (M) | Salto en Colombia Sub-17, segundos 9,9 a 10,5. Se probó un arreglo el 29 de diciembre, no mejoró y se retiró |
| Calibración: después de un corte | Sí | Parcial | 7 de 7 planos abiertos, desde la primera imagen (M) | Fundidos lentos |
| Rendimiento | Sí | Parcial | Proyecto de 20.000 eventos: 31 MB (simulador, M). Reposo, reproducción y exportación (A). Doce cambios de proyecto: de 949 a 869 MB, sin fuga (M) | Sesiones largas y equipo de 4 GB |
| Presentación | Sí | Parcial | Una pantalla: 46 cuadros por segundo sin retrasos, cambio de clips, pantalla completa ocho veces, dibujos temporales y cuatro aperturas sin acumular memoria (M) | Segunda pantalla real |
| Interfaz | Sí | Sí | 1280×672 y 900×560 (A) | Táctil real, «Paneles libres» y captura con cámara |
| Codificación | Sí | Sí | Simulador, con 3.001 eventos: buscar, elegir y editar en menos de 0,2 s; marcar uno, unos 25 ms. Alejar la línea de tiempo llega a 0,25 s por cuadro (M) | Uso en Tobby |
| Instalador | Configurado | No | No | Generarlo, instalarlo en un equipo limpio y probarlo |

## Pruebas automáticas del 29 de diciembre

- **Interfaz, todas:** 1.301 de 1.301 correctas, en 130 archivos, con todos los cambios del día. Las 15 que fallaban el 28 de diciembre estaban desactualizadas; ninguna escondía un fallo.
- **Rust, todas:** 284 correctas: 20 de la base del proyecto, 135 del motor y 129 de la aplicación. Se omiten 9, que necesitan un video, un modelo o una cámara.

## Antes de entregar un instalador

1. **Subir la rama.** El trabajo ya está guardado en `interfaz-nueva-y-estabilidad`, pero solo en este equipo.
2. **Cambiar el identificador `com.tauri.dev`**, que es el de ejemplo. Los ajustes viven en esa carpeta: cambiarlo exige trasladarlos.
3. **Reentrenar el detector de jugadores** con datos aptos para vender. El actual usa imágenes que no lo permiten.
4. **Revisar la licencia de FFmpeg:** el que se incluye está compilado con GPL v3, que pone condiciones al distribuirlo.
5. Probarlo en un equipo sin herramientas de desarrollo.

## Los nueve hallazgos de la auditoría B1, comprobados el 29 de diciembre

| Hallazgo | Estado | Con qué se comprobó |
|---|---|---|
| B1-01 Errores de guardado | Cerrado | Lo que no se escribe queda marcado y se reintenta; el cierre espera y avisa. Pruebas, y base bloqueada en la app (A) |
| B1-02 Animaciones incompletas en AMD | Cerrado | Ese compositor ya no existe. El motor rápido usa el mismo cálculo de animaciones que el lienzo |
| B1-03 Fidelidad del compositor | Cerrado en AMD | 73 de 76 visualizaciones (A), y Superficie y Zona 14 cuadro a cuadro (M). Faltan NVIDIA e Intel |
| B1-04 Motivo del cambio de motor | Cerrado | El historial dice por qué se usó otro |
| B1-05 Compositor fuera del paquete | Cerrado | No hay ejecutable extra |
| B1-06 Caché de superficies | Cerrado | Solo quedan las de la secuencia abierta y un fallo se reintenta. Probado con un archivo real (M) |
| B1-07 Memoria de proyectos grandes | Medido, no es un problema | Con 0, 5.000 y 20.000 eventos la interfaz ocupa 18, 21 y 31 MB y tarda lo mismo en abrir (simulador, M). Falta un equipo real de 4 GB |
| B1-08 Trabajo sin guardar en git | Cerrado en local | Rama `interfaz-nueva-y-estabilidad`. Falta subirla |
| B1-09 La integración continua no prueba los recursos | Abierto | `ci.yml` sigue creando archivos vacíos. Va con el instalador |
