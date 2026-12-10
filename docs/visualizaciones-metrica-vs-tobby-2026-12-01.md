# Visualizaciones: Metrica Nexus frente a Tobby

Fecha: 2026-12-01. Actualiza y corrige [visualizaciones-paridad-metrica-2026-11-30.md](visualizaciones-paridad-metrica-2026-11-30.md).

## Resumen

- **Catálogo idéntico.** Las 70 visualizaciones existen en los dos programas, con las mismas piezas, jerarquía, opciones, colores, duraciones y transiciones. Se comparó opción por opción con un script: 0 diferencias de datos. Solo cambian tres cosas a propósito: las imágenes (Tobby usa arte propio), los jugadores del preset (vacíos) y la marca `centeredShape` de las formas planas.
- **Opciones cubiertas.** Toda opción del catálogo que lee el código de Metrica también la lee Tobby, en los 18 tipos de pieza. Los valores de las listas y los 9 tipos de transición del catálogo se reconocen en los dos.
- **Dibujo portado casi línea por línea.** Varias fórmulas son idénticas: el zoom de la Lupa, el factor 2D→3D, la distancia por tramo y el anclaje de la línea.
- **Las diferencias reales están en el comportamiento.** Algunas eran errores y se corrigieron en esta sesión. Quedan:
  - una diferencia de datos (Tamaño de equipo);
  - un error con las pausas de la secuencia, que se corrigió y se probó en la app.
- **El informe del 30-11 se equivocaba en tres puntos.** Daba por cubierta la Distancia, que tenía 4 errores. Decía que Fuera de juego funciona como en Metrica, pero el criterio es distinto. Y no detectó el problema de las pausas.

## Cómo se comparó

1. **Datos del catálogo**: un script carga los 9 archivos de catálogo de Metrica (`reconstructed/.../group-layouts/*-visualizations-layout.model.ts`) y el de Tobby (`visualization-catalog.data.ts`), y compara cada pieza y cada opción, también dentro de listas y transiciones.
2. **Opciones leídas por el código**: para cada tipo de pieza, se buscó cada opción del catálogo en el código de Metrica que dibuja ese tipo (más su base) y en la clase equivalente de Tobby.
3. **Valores y transiciones**: cada valor de lista (`selected`) y cada transición y contenedor animado del catálogo se buscó en el código de los dos.
4. **Lectura del código** de los tipos con lógica propia: línea y texto (Distancia), Fuera de juego, Tamaño de equipo, Lupa, Arrastre, radar de campo, Rastro y Trayecto futuro.
5. **Pruebas en la app** (Recording 9 del proyecto «Prueba Beta», cancha calibrada y tracking de jugadores): Distancia con 1 y 2 jugadores, dibujo y arrastre de líneas 3D, cambio de zoom en pausa, Foco 01.

Los scripts quedaron en la carpeta temporal de la sesión: `compare-viz.cjs`, `options-usage.cjs` y `enum-usage.cjs`.

## Diferencias del catálogo

| Qué | Metrica | Tobby | Motivo |
|---|---|---|---|
| Imágenes (destellos, cruz, tilde, logo, camiseta, cancha) | Arte de Metrica (`assets/img/...`) | Arte propio (`app:visualizations/...`) | No copiar arte ajeno |
| `trackIds` del preset | Vienen en el preset | Vacíos | Se eligen al insertar |
| Formas planas | Centradas por geometría (`fillGeometry.center()`) | Marca `centeredShape: true` | Mismo resultado; los dibujos viejos de Tobby siguen anclados en la esquina |
| Nombres | Traducción de Metrica | Igual, más 33 nombres que Metrica no traduce al español | — |

Sin diferencias en: piezas, jerarquía, orden, opciones, colores, tamaños, duraciones de transición, anclajes, 3D/tracking y opciones favoritas (★).

## Comparación por tipo de pieza

En el catálogo hay 18 tipos de pieza. Para cada uno se indica cómo lo hace Metrica, cómo lo hace Tobby y en qué quedó.

| Tipo | Uso en el catálogo | Metrica | Tobby | Estado |
|---|---|---|---|---|
| **Línea** (`line`) | 14 (flechas, Enlace, Distancia, tamaño de equipo) | Un tramo por cada par de puntos seguidos; los jugadores reemplazan los puntos desde el final; los primeros quedan fijos | Igual desde esta sesión | **Corregido hoy.** Antes: con 1 jugador la línea entera se iba a sus pies; con 3 o más, un solo tramo. Dibujar y arrastrar en 3D usaba coordenadas del lienzo (la línea quedaba fuera de la cancha o saltaba ~35 m). |
| **Texto** (`text`) | 38 | Una copia del texto por tramo de la línea padre; cada copia mide su tramo; 10 variables | Igual desde esta sesión; mismas variables más `%countdown%` | **Corregido hoy.** En 2D, con un punto fijo, Tobby mide la distancia de verdad; Metrica muestra 0.0 m (diferencia a propósito). |
| **Forma plana** (`shape-planar`) | 46 | Rectángulo con borde, radio de esquina, textura, `offsetWidth`, ajuste a su texto | Igual | Igual. Tamaño 3D pasado a la cancha al insertar, como Metrica (`updatePayloadByFactor`). |
| **Círculo** (`circle`) | 5 | Shader con relleno y borde, radio X/Y | Igual | Igual (sin prueba de imagen) |
| **Anillo** (`ring`) | 22 | Arcos, huecos, grosor, ancho de la caja del jugador | Igual | Igual (sin prueba de imagen). El contenedor animado `ringrotation` de 1 preset no lo usa ninguno de los dos. |
| **Halo / foco** (`halo`) | 12 | Aro y columna de luz, altura, desvanecido | Igual; shader propio | Igual en función; brillo no comparado con imágenes |
| **Radar** (`radar`) | 5 | Cuarto de círculo con degradado que gira | Igual; shader propio | Igual en función |
| **Polígono / mano alzada** | 1 + 1 | Línea cerrada con relleno / trazo suavizado | Igual | **Corregido hoy**: en 3D se dibujaban con coordenadas del lienzo |
| **Lupa** (`magnifier`) | 1 | Zoom `0,12 + 0,1·(1−zoom)` del alto del video | Misma fórmula | Igual |
| **Arrastre** (`dragger`) | 1 | Recorta al jugador por color de césped y lo mueve; fantasma en el origen | Igual (chroma, fantasma, `moveIn`/`moveOut`) | Igual; falta probar con césped real |
| **Rastro** (`trace`) | 1 | Un punto por cuadro, promedio de 200 ms, solo cuadros detectados; recalcula sus cuadros si cambian las pausas | Igual en muestreo (corregido en esta sesión); **no tiene en cuenta las pausas** | Ver «Pausas» |
| **Trayecto futuro** (`future-trail`) | 1 | Igual que Rastro, hacia adelante, aparece con la transición de entrada | Igual (corregido en esta sesión) | Ver «Pausas» |
| **Radar de campo** (`field-radar`) | 6 | Cancha, jugadores, dorsales, balón, cámara propia o del video, dibujos 3D en el radar o también en el video | Igual | **Corregido en esta sesión**: la cámara propia se usaba aunque estuviera desactivada. El balón no se ve porque el modelo de Tobby no lo detecta. |
| **Fuera de juego** (`offside`) | 1 | Línea de defensa en el **borde del rectángulo del equipo rival** (`TeamHandler.calculateData`); atacante en el borde del propio; roja/verde | Igual desde el 01-12 (antes: penúltimo defensor y balón) | **Igual (corregido).** Hereda la diferencia de datos de Tamaño de equipo: el rectángulo sale de los jugadores visibles. |
| **Tamaño de equipo** (`team-size`) | 3 | Rectángulo de **todos los jugadores** del archivo de tracking del equipo | Rectángulo de los jugadores **que se ven en el video** (tracking propio) | **Distinto por los datos.** Con cámara de transmisión, Tobby puede medir un equipo más chico. |
| **Superficie** (`surface`) | 1 | Archivo `.srf` del video | Igual (lector, caché, shader) | Igual en código; sin archivo real de prueba |
| **Grupo** (`group`) | 33 | Agrupa y transforma piezas | Igual | Igual |

### Seguir a varios jugadores

| Aspecto | Metrica | Tobby |
|---|---|---|
| Pieza con varios jugadores | Una instancia de la pieza (y de sus hijos) por jugador | Una copia del dibujo por jugador; mismo resultado |
| Línea entre jugadores | Un tramo por par; si un jugador no se ve, se ocultan solo sus tramos | Igual (corregido en esta sesión) |
| Texto hijo de la línea | Una copia por tramo | Igual (corregido hoy) |
| Pies → cancha (3D) | Punto del césped bajo los pies; el anclaje Y pasa a ser altura | Igual (corregido en esta sesión; antes el anclaje iba al revés y quedaba bajo los pies) |
| Etiquetas del tracking | Al derecho | Igual (antes salían espejadas; corregido) |
| Velocidad | Promedio de pasos cuadro a cuadro en ±1 s | Igual (corregido en esta sesión) |

## Diferencias que siguen

### 1. Pausas de la secuencia (error, corregido el 01-12)

**Corregido.** El lienzo recibe las pausas de la secuencia y lee la calibración, el tracking, el balón, los rastros y la Superficie en el tiempo del video. Lo mismo hacen:
- la exportación;
- la revisión de calibración y el paso de tamaños a la cancha al insertar;
- el inicio del seguimiento de jugadores;
- alargar un dibujo al terminar el seguimiento y saltar al cuadro donde se detuvo;
- editar la calibración.

Probado en la app: con una pausa de 5 s antes de la Distancia del jugador 7, después de la pausa la línea siguió en sus pies y la calibración en las líneas de la cancha.

Lo que había antes:

En Metrica el tracking usa la hora del **video**, y el Rastro recalcula sus cuadros cuando cambian las pausas (`_onPausesChanged`). En Tobby, el reproductor descuenta las pausas para mostrar el video (`mediaTimeAt`). La calibración y el tracking, en cambio, usan la hora de la **secuencia** más `fromTime`, sin descontarlas:
- calibración: `_updateFieldCalibration`;
- pies de los jugadores: `_trackedFieldPoint`;
- rastro: `_trackedTrail`.

Efecto esperado: después de una pausa, los dibujos 3D, los que siguen jugadores y los rastros se corren tantos segundos como dure la pausa. **No se probó en la app.**

### 2. Fuera de juego (igualado a Metrica el 01-12)

Ahora Tobby hace lo mismo que Metrica: la línea de defensa en el borde del rectángulo de todo el equipo rival (incluido el arquero si está en el tracking) y la de ataque en el borde del propio, sin balón ni mitad de cancha. Antes usaba el penúltimo defensor y el balón. Como el rectángulo sale de los jugadores que se ven en el video (punto 3), la línea puede quedar en otro lugar que en Metrica si un defensor no está en la imagen.

### 3. Tamaño de equipo y radar de tamaño (datos distintos)

La fórmula es la misma, pero Tobby solo tiene los jugadores que detecta en la imagen. Con cámara de transmisión casi nunca se ven los 11, y el rectángulo sale más chico que el de Metrica con tracking completo.

### 4. Distancia en 2D sin jugadores (a propósito)

Metrica muestra «0.0 m» si un extremo es un punto fijo y el dibujo es 2D. Tobby lleva el punto al césped y mide.

### 5. Balón

El radar de campo acepta balón (como Metrica), pero el modelo de Tobby detecta jugadores y árbitros, no el balón. Fuera de juego ya no usa el balón, igual que Metrica.

### 6. Apariencia

Los shaders de halo, radar, anillo y chroma son reimplementaciones; las fuentes (Troika y fuentes del sistema) pueden rasterizar distinto. No hay comparación píxel a píxel con Metrica.

## Corregido en esta sesión

| # | Qué | Visualizaciones afectadas |
|---|---|---|
| 1 | Etiquetas del tracking espejadas | Todas las que muestran jugadores |
| 2 | Anclaje de tracking invertido (quedaba bajo los pies) y altura en 3D | ID 01–04, ID + Anillo 01/02, Velocidad, Camiseta 01/02, Lupa |
| 3 | Rastro / Trayecto futuro: dibujo relativo, visibilidad con la transición, muestreo por cuadro con promedio de 200 ms | Rastro, Trayecto futuro |
| 4 | Radar de campo con cámara propia aunque estuviera desactivada | Radares de campo |
| 5 | Tamaños 3D sin pasar a la cancha al insertar | Todas las 3D |
| 6 | Tramos ocultos por jugador no visible | Enlace, Distancia, Polígono |
| 7 | Velocidad: promedio como Metrica | Velocidad |
| 8 | Distancia: 1 jugador, 3 o más (medida por tramo), punto fijo ↔ jugador | Distancia |
| 9 | Dibujos 3D corridos al cambiar el zoom en pausa | Todas las 3D con jugadores |
| 10 | Líneas 3D dibujadas con coordenadas del lienzo | Flechas 3D, Polígono, Mano alzada, Distancia, Enlace |
| 11 | Arrastrar dibujos 3D (saltaban) | Todas las 3D |
| 12 | Asas de la línea de tiempo en barras cortas; búsqueda del panel | (interfaz) |
| 13 | Calibración, tracking, rastros y Superficie sin descontar las pausas de la secuencia | 45 (todas las marcadas «Pausas») |
| 14 | Fuera de juego con otro criterio (penúltimo defensor y balón) | Fuera de Juego |

## Las 70 visualizaciones

Leyenda del estado frente a Metrica:
- **Igual**: datos idénticos y lógica portada; sin diferencias conocidas.
- **Igual (corregido)**: tenía una diferencia y se corrigió en esta sesión.
- **Probada**: además se vio funcionar en la app hoy.
- **Distinta**: hay una diferencia conocida (ver arriba).
- **Pausas**: la afectaba la diferencia 1 si la secuencia tenía pausas (corregida el 01-12).

| # | Visualización | Piezas | Necesita | Estado frente a Metrica |
|---:|---|---|---|---|
| 1 | Radar 2D 01 | radar de campo | — | Igual (corregido: cámara); sin balón |
| 2 | Radar 2D 02 | radar de campo | — | Igual (corregido: cámara); sin balón |
| 3 | Mini-Radar 2D | radar de campo | — | Igual (corregido: cámara); sin balón |
| 4 | Radar de Campo 3D | radar de campo | Calibración | Igual; Pausas |
| 5 | Radar de Tamaño de Equipo | radar + tamaño de equipo + formas + textos | Tracking + calibración | Distinta (datos de tamaño); Pausas |
| 6 | Radar 3D Fijo | radar de campo | Calibración | Igual; Pausas |
| 7 | Forma 3D | forma plana | — | Igual (corregido: arrastre 3D) |
| 8 | Rectángulo 2D | forma plana | — | Igual |
| 9 | Círculo | círculo | — | Igual |
| 10 | Radar con Círculo | grupo + círculo + radar | — | Igual |
| 11 | Flecha 01 | línea | — | Igual (corregido: dibujo y arrastre en 3D) |
| 12 | Flecha 02 | línea | — | Igual (corregido: dibujo y arrastre en 3D) |
| 13 | Flecha 03 | línea | — | Igual (corregido: dibujo y arrastre en 3D) |
| 14 | Flecha 04 | línea | — | Igual (corregido: dibujo y arrastre en 3D) |
| 15 | Polígono | polígono | — | Igual (corregido: dibujo en 3D) |
| 16 | Mano Alzada | mano alzada | — | Igual (corregido: dibujo en 3D) |
| 17 | ID 01 | forma + texto | Tracking opcional | Igual (corregido: anclaje); Pausas |
| 18 | ID 02 | forma + texto | Tracking opcional | Igual (corregido: anclaje); Pausas |
| 19 | ID 03 | forma + texto | Tracking opcional | Igual (corregido: anclaje); Pausas |
| 20 | ID 04 | forma + texto | Tracking opcional | Igual (corregido: anclaje); Pausas |
| 21 | Nueva Imagen... | forma plana | Archivo | Igual |
| 22 | Campo | forma plana | — | Igual con arte propio |
| 23 | Icono 01 | círculo + texto | Tracking opcional | Igual; Pausas |
| 24 | Icono 02 | círculo + texto | Tracking opcional | Igual; Pausas |
| 25 | Camiseta 01 | forma + texto | Tracking opcional | Igual con arte propio (corregido: anclaje); Pausas |
| 26 | Camiseta 02 | forma + texto | Tracking opcional | Igual con arte propio (corregido: anclaje); Pausas |
| 27 | Marca 3D | forma plana | Tracking opcional | Igual con arte propio; Pausas |
| 28 | Cruz 3D | forma plana | Tracking opcional | Igual con arte propio; Pausas |
| 29 | Anillo 01 | grupo + anillos + halo | Tracking opcional | Igual; Pausas |
| 30 | Foco 01 | halo | Tracking opcional | Igual, **probada**; Pausas |
| 31 | Enlace | línea | 2 jugadores | Igual (corregido: tramos ocultos, 1 jugador, 3D); Pausas |
| 32 | ID + Anillo 01 | grupos + anillos + halo + formas + texto | Tracking opcional | Igual (corregido: anclaje); Pausas |
| 33 | Enlace + Anillo 01 | grupos + anillos + línea | Tracking | Igual (corregido: línea); Pausas |
| 34 | Lupa | lupa | Tracking opcional | Igual (misma fórmula de zoom; corregido: anclaje); Pausas |
| 35 | Rastro | rastro | Tracking + calibración | Igual (corregido: muestreo y dibujo); Pausas |
| 36 | Trayecto Futuro | trayecto futuro | Tracking + calibración | Igual (corregido: muestreo y aparición); Pausas |
| 37 | Distancia | línea + texto | Tracking | Igual (corregido: 4 errores), **probada**; en 2D mide (a propósito); Pausas |
| 38 | Arrastre | arrastre | Video | Igual |
| 39 | Radar | radar | Tracking opcional | Igual; Pausas |
| 40 | Segmentos | anillo | Tracking opcional | Igual; Pausas |
| 41 | Velocidad | forma + texto | Tracking + calibración | Igual (corregido: promedio y anclaje); Pausas |
| 42 | Anillo 02 | grupo + círculo + anillo + halo | Tracking opcional | Igual; Pausas |
| 43 | Anillo 03 | grupo + anillo + halo | Tracking opcional | Igual; Pausas |
| 44 | Anillo 04 | grupo + anillo + radar | Tracking opcional | Igual; Pausas |
| 45 | Anillo 05 | grupo + halo + anillos | Tracking opcional | Igual; Pausas |
| 46 | Anillo 06 | grupo + anillos | Tracking opcional | Igual; Pausas |
| 47 | Anillo 07 | grupo + anillos | Tracking opcional | Igual; Pausas |
| 48 | Anillo 08 | grupo + halos + anillo | Tracking opcional | Igual; Pausas |
| 49 | ID + Anillo 02 | grupos + anillos + forma + texto | Tracking opcional | Igual (corregido: anclaje); Pausas |
| 50 | Enlace + Anillo 02 | grupos + anillos + radar + línea | Tracking | Igual (corregido: línea); Pausas |
| 51 | Foco 02 | grupo + halo + radar + anillo | Tracking opcional | Igual; Pausas |
| 52 | Foco 03 | halo | Tracking opcional | Igual; Pausas |
| 53 | Foco 04 | grupo + halos | Tracking opcional | Igual; Pausas |
| 54 | Líneas de Tamaño de Equipo | tamaño de equipo + líneas + textos | Tracking + calibración | Distinta (solo jugadores visibles); Pausas |
| 55 | Área de Tamaño de Equipo | tamaño de equipo + formas + textos | Tracking + calibración | Distinta (solo jugadores visibles); Pausas |
| 56 | Fuera de Juego | fuera de juego + forma + líneas | Tracking + calibración | Igual (corregido: criterio de Metrica); datos de jugadores visibles; Pausas |
| 57 | Canales | grupo + 5 formas | Calibración | Igual; Pausas |
| 58 | Espacios Medios | grupo + 2 formas | Calibración | Igual; Pausas |
| 59 | Zona 14 | grupo + 2 formas | Calibración | Igual; Pausas |
| 60 | Tercios | grupo + 3 formas | Calibración | Igual; Pausas |
| 61 | Superficie | superficie | Calibración + archivo | Igual en código; Pausas |
| 62 | Texto 2D | texto | — | Igual |
| 63 | Texto 3D | texto | — | Igual |
| 64 | Título 01 | grupo + formas + textos | Posición fija | Igual con arte propio |
| 65 | Título 02 | forma + texto | Posición fija | Igual |
| 66 | Cronómetro 01 | forma + texto | — | Igual |
| 67 | Cronómetro 02 | forma + texto | — | Igual |
| 68 | Marcador | grupo + formas + textos | — | Igual (los goles se escriben a mano en los dos) |
| 69 | Texto Lateral 01 | forma + texto + forma | — | Igual con arte propio |
| 70 | Texto Lateral 02 | grupo + textos + forma | — | Igual con arte propio |

Conteo: 
- 70 con los mismos datos que Metrica.
- 27 con alguna corrección de esta sesión.
- 2 vistas funcionando en la app hoy: Distancia y Foco 01.
- 5 con una diferencia conocida: Radar de Tamaño de Equipo, las dos de Tamaño de equipo y Fuera de juego por los datos (solo jugadores visibles), y Distancia porque en 2D mide.
- 45 afectadas por el error de pausas cuando la secuencia tenía pausas (ya corregido).

## Qué no se verificó

- Comparación en pantalla con Metrica abierta: no se hizo; todo lo anterior sale del código de Metrica reconstruido y de pruebas en Tobby.
- Comparación píxel a píxel de shaders y fuentes.
- Tamaño de equipo, Fuera de juego y Superficie con datos reales en pantalla.
- Ninguna visualización se exportó a video en esta sesión.
