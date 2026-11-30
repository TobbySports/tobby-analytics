# «Tracking de Jugadores» de Metrica Nexus (el que se elige con clics) · 29 de noviembre de 2026

Estudio de comportamiento a partir del código de la interfaz instalada (mapas de fuentes de
`app.asar`): `player-tracking.service.ts` (1765 líneas), `local-tracking-live.class.ts`,
`track-box-input.ts`, `track-position.controller.ts`, `object-tracking.class.ts`,
`player-tracking-button.component.ts`, `annotation-timeline.component.ts` y los textos en
español (`assets/languages/es.json`). Solo se caracteriza cómo funciona; no se copia código. El
motor nativo (`local-tracking.dll`) ya estaba caracterizado en
`estudio-seguimiento-jugadores-metrica-2026-11-28.md` (un rastreador visual CSRT de OpenCV por
jugador, video a 540 p y 25 cps, zona de búsqueda 3× la caja).

## 1. Qué es

Hay dos tracking de jugadores en Nexus:

| | Tracking de Clip Completo (ATD) | **Tracking de Jugadores** (este) |
|---|---|---|
| A quién sigue | A todos | Solo a los jugadores del **dibujo elegido** |
| Cómo empieza | «Procesar tracking de clip completo» | Se eligen jugadores con clics y se pulsa «Iniciar Tracking Automático de Jugadores» |
| Cómo sigue | En segundo plano, todo el clip | **Automático, en vivo**: el video se reproduce sin sonido detrás del rastreador |
| Si pierde a alguien | Lo une después o queda hueco | **Se pausa** en ese cuadro para que se corrija |
| Además | — | Modo **manual** por cuadros clave: se mueve la caja en distintos cuadros y se interpola |

Siempre trabaja **sobre el dibujo seleccionado**: los jugadores que sigue son los de su lista
«Tracking de Jugadores» (`trackIds`), y al terminar el dibujo dura lo que duró el seguimiento.

Textos de la interfaz (español):
- Menú de la franja: «Iniciar Tracking Automático de Jugadores» y «Mostrar Indicación de Tracking de Jugadores».
- Ayuda: «Para el Tracking de Jugadores Automático, simplemente haz clic en el botón Procesar. Para el Tracking de Jugadores Manual: ajusta la caja para modificar la visualización; reproduce/pausa el vídeo continuamente y ajusta la caja, si es necesario.»
- Configuración del dibujo: «Añadir Jugador…», «Nuevo Jugador», «Seleccionar Jugador», «Renombrar Jugador», «Eliminar Jugador», «Eliminar Jugadores», «Desvincular Posición de Jugador».
- Es una función de pago (`ProtectedFeature.LocalPlayerTracking`; en la lista de ventajas «Tracking Automático de Jugadores»).

## 2. Cuándo está disponible

**Elegir jugadores** (`isManualEnabled`) solo si:
- hay un único dibujo seleccionado, con «Tracking de Jugadores» marcado;
- es un dibujo de video o un grupo (no un componente de video), y en un grupo ninguna pieza tiene jugadores;
- no corre el tracking de clip completo, ni el automático, ni el video se está reproduciendo o saltando.

**Iniciar el automático** (`isAutoEnabled`) solo si:
- el medio es un video (no una pizarra) y no corre el tracking de clip completo;
- hay al menos un jugador «habilitado» (con caja válida en el cuadro actual);
- quedan al menos `_MIN_FRAMES_DIFF` = 10 cuadros hasta el final del clip.

Antes de empezar pide permiso para **convertir el video** si hace falta (`askForPermissionToConvert`).

## 3. Elegir jugadores

- Con el dibujo elegido y el modo disponible, el lienzo muestra **triángulos** sobre cada persona
  (`track-position.controller.ts`): los jugadores que ya existen (de cualquier tracking) en ese
  cuadro y, si no viene de la nube, una **detección en vivo de ese cuadro** (`automatedTrackingDataService.detect`) para
  los que no tienen track (se descartan las que se solapan ≥ 0,5 con uno existente). Si en el
  cuadro hay al menos 6 jugadores válidos del ATD, no detecta.
- Clic en un triángulo de un jugador existente → se agrega a la lista del dibujo.
- Clic en una detección o en cualquier punto → `addTrackByCoords`: crea un **track nuevo** («Track N», equipo `player-tracking`, puesto Defensa por defecto) con esa caja en el cuadro actual (sin caja: una de 2 % × 7 % de la imagen en el centro). Si hay calibración, guarda también la posición en la cancha. Se escribe en el archivo `.trk` (copiándolo antes si otro clip lo comparte) y se agrega al dibujo.
- Cada jugador agregado queda «habilitado para el automático» (`enableAutoTrack`) con su caja en ese cuadro. Si el cuadro está fuera del dibujo, **el dibujo se alarga** hasta ahí.

## 4. Corregir a mano (modo manual, «MPT»)

- La caja de cada jugador se arrastra o se redimensiona (`track-box-input.ts`).
- Si el cuadro actual no tenía caja (keyframing), se **interpola** desde la última caja válida; si
  se movía la caja mientras se reproducía, se interpola solo lo vacío entre los dos cuadros; si
  no, se **suaviza** alrededor del cuadro actual.
- Cada corrección vuelve a «habilitar» al jugador para el automático desde ese cuadro.
- Todas las escrituras al archivo pasan por una sola cola (dos escrituras a la vez desincronizaban el archivo).

## 5. Seguimiento automático

Al iniciar (`_startAutoTracking`):
1. Prepara el motor con el cuadro actual (`setupTracking` con la ruta del video, el cuadro, 25 cps, 540 p, relleno 3,0).
2. Carga cada jugador habilitado con su caja (pasa el ancla de los pies a la esquina superior izquierda). Los que están fuera de la imagen se descartan. Sin ninguno, no empieza.
3. **Silencia el video**, marca «en curso» y escucha la rueda, el clic y el teclado del usuario: **cualquiera de ellos detiene el seguimiento** en el cuadro actual. Mientras tanto, se desactivan las demás acciones.
4. Arranca el motor, que decodifica el video por su cuenta y manda, por cada cuadro, la caja de cada jugador.

Por cada cuadro recibido (`_onTrackingFrame`):
- **Reproducción detrás del motor:** espera unos 20 cuadros de ventaja (2 × `_MIN_FRAMES_DIFF`) antes de reproducir. Si el motor se atrasa, baja la velocidad a la mitad (mínimo 0,25×; por debajo, pausa); si se adelanta, la sube (máximo 1×). Si la reproducción alcanza al motor, se pausa.
- Guarda cada caja en el `.trk`. Si faltaron cuadros entre dos respuestas, **interpola** caja, posición en la cancha y velocidad.
- Con calibración: proyecta los pies a la cancha y recalcula la velocidad.
- **Si un jugador falta en la respuesta o sale de la imagen:** borra ese cuadro (para avisar), lo saca de la lista y hace una **pausa diferida**: deja que la reproducción llegue a ese cuadro y ahí se detiene. Si pasa en el primer cuadro, termina enseguida. Al llegar al final del clip, también termina.

Al terminar (`_onTrackingFinish` / `_finishTracking`):
- **Suaviza** el tramo seguido (cajas y posiciones en la cancha) y lo guarda.
- Restaura la velocidad y el sonido, **alarga el dibujo** hasta el cuadro alcanzado (o hasta el final del clip si quedó a menos de 10 cuadros) y salta a ese cuadro para que se vea el dato correcto.
- Los jugadores sin caja válida en el cuadro actual quedan **deshabilitados**; se vuelven a habilitar con un clic o arrastrando su caja. Así se corrige y se continúa.

## 6. Otras acciones

- **Partir** (`splitTrack`): copia la parte desde el cuadro elegido a un track nuevo (que no se agrega al dibujo) y borra esa parte del original.
- **Renombrar** y **eliminar** jugador (eliminar del archivo está a medio hacer en Nexus: solo se quita del dibujo).
- **Restablecer Tracking de Jugadores**: borra todos los datos de tracking de jugadores del clip (pide confirmación).
- Un solo formato `.trk` para este tracking y el de clip completo; un jugador puede venir de cualquiera de los dos.

## 7. Qué tiene Tobby y qué falta (actualizado la misma noche)

| Pieza | Tobby hoy |
|---|---|
| Lista de jugadores en el dibujo, anclar, copias por jugador, grupos | ✅ (con el tracking de clip completo) |
| Triángulos/cajas para elegir sobre el video | ✅ cajas del tracking de clip completo; ✅ detección en el punto del clic para quien no tiene track |
| Crear un jugador con un clic donde no hay track | ✅ |
| Mover/redimensionar la caja de un jugador, con interpolación y suavizado | ◐ «Mover jugador aquí» (clic derecho); sin arrastrar |
| Seguimiento automático desde el clic, con pausa al perderlo | ✅ (en segundo plano; salta al cuadro donde se perdió) |
| Detener con rueda, clic o tecla; silenciar; velocidad adaptada | ◐ detener sí; sin reproducción detrás del motor |
| Alargar el dibujo hasta donde llegó el seguimiento | ✅ |
| Franja «Tracking de jugadores» en la línea de tiempo | ✅ con avance |

## 8. Cómo hacerlo en Tobby (propuesta)

1. **Motor en Rust**: seguir a uno o varios jugadores desde su caja, cuadro a cuadro, sin OpenCV. Usar lo que ya existe: el lector de FFmpeg, el movimiento de cámara y el detector (cada pocos cuadros, para corregir la deriva y detectar si se perdió). Por cada jugador, la caja nueva sale de la detección que mejor coincide con su predicción y su apariencia; si no hay ninguna creíble, **se pierde** (no se inventa).
2. **Comando Tauri** con eventos por cuadro, como el de clip completo pero de un jugador o pocos y en vivo; cancelable.
3. **Interfaz**: la franja naranja con «Iniciar Tracking Automático de Jugadores»; video silenciado detrás del motor; cualquier clic, tecla o rueda lo detiene; pausa en el cuadro donde se perdió; alarga el dibujo.
4. **Correcciones**: arrastrar la caja de un jugador en un cuadro (y que se interpole), y crear un jugador nuevo con un clic donde no hay caja.
5. **Un solo formato**: guardar estos jugadores en el mismo resultado `*.jugadores.json`, para que todo lo demás (anclaje, exportación, correcciones) funcione igual.
