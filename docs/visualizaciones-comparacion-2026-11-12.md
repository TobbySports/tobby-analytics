# Visualizaciones: Metrica vs Tobby (12/11/2026)

> **Documento histórico.** La revisión funcional y física más reciente, que incluye tracking real, calibración, Superficie y las diferencias detectadas después de esta fecha, está en [visualizaciones-paridad-metrica-2026-11-30.md](visualizaciones-paridad-metrica-2026-11-30.md).

Comparación hecha sobre los datos, no a ojo:
- **Metrica:** los 9 catálogos de `features/visualizations/models/group-layouts` (75 entradas; algunas aparecen en dos categorías) y los paneles de ajustes de `features/options/models/*-layout.model.ts`.
- **Tobby:** `core/services/visualization-catalog.ts` y `core/services/rendering/drawing-option-fields.ts`.

Por cada visualización se compararon las piezas, la jerarquía, los colores, las animaciones de entrada, salida y bucle, si va debajo de los jugadores (chroma), si va sobre el césped con perspectiva y si sigue a un jugador.

## Estado al 12/11: catálogo igualado a la referencia (sin compilar para la app)

- **Datos idénticos.** `tools/import-metrica-visualizations.cjs` convierte los 9 catálogos de la referencia en `core/services/visualization-catalog.data.ts`: las mismas 70 visualizaciones con sus piezas, opciones, colores, animaciones, ajustes favoritos (★), nombres en español («Anillo 01», «Arrastre», «Trayecto Futuro»…) y categorías («Visualizaciones de Jugador», «Visualizaciones Tácticas», «Visualizaciones de Tablero»…). Se cargan en diferido: un bloque aparte de 13 KB comprimidos; la carga inicial no cambia.
- **Habilitación como la referencia** (`getAnnotationRequirements`). Sin cancha calibrada:
  - 57 se usan en 2D;
  - 9 necesitan la cancha: radares 3D, rastro, trayecto futuro, canales, espacios medios, zona 14, tercios y superficie;
  - 4 necesitan además datos de seguimiento: fuera de juego, las dos de tamaño de equipo y el radar de tamaño de equipo.

  Corrige lo que se dijo antes de «52 deshabilitadas»: la referencia pasa a 2D lo que no es sólo 3D.
- **Inserción como la referencia** (`getPresetFactory` y `applyUpdateAnnotationsForPreset`):
  - empieza en el momento actual y dura 1 s;
  - va al centro del video (o donde se suelta);
  - sin calibración, lo 3D pasa a 2D y lo que sólo puede ser 3D no se agrega;
  - se quitan los jugadores asignados;
  - cada dibujo hereda de su raíz el 3D, el chroma y el tracking;
  - «Nueva Imagen...» pide el archivo y ajusta el tamaño a su proporción.
- **Motor:**
  - las animaciones `position`, `rotation` y `scale` se aplican con datos por eje y en bucle, como en `object-tracking` de la referencia;
  - el rectángulo admite imagen como textura (teñida, con desplazamiento y repetición por forma);
  - el radar ya no gira dos veces.

  `ringrotation` no tiene efecto en la referencia, así que tampoco en Tobby.
- **Imágenes propias** (`tools/make-visualization-images.py`): destello y destello en anillo (APNG animados), cruz, tilde, escudo y silueta de camiseta. No se copió el arte de la referencia.
- **Después de verlas en la app real (release), se igualó además:**
  - **Rectángulo centrado como la referencia** (`fillGeometry.center()`, anclaje `+tamaño × anclaje`): los textos quedan dentro de sus recuadros en títulos, marcador, textos laterales y cronómetros. Lo usan los datos importados y los rectángulos nuevos (`centeredShape`); los dibujos guardados antes no se mueven.
  - **Anclaje del texto relativo a su tamaño** (`ancho × x`, `½ alto × y`), como la referencia: el «10» queda sobre la camiseta.
  - **Visualizaciones de dibujo:** flechas 01 a 04, polígono y mano alzada activan la herramienta y se dibujan con el ratón con su estilo. En enlaces y distancia, la línea vacía se dibuja arrastrando con la visualización seleccionada (como `LineInput`).
  - **Miniaturas:** las piezas se estiran para la foto (duran 1 s), y las de dibujo usan una forma de muestra propia. Las miniaturas de la referencia son imágenes renderizadas por Metrica y no se copiaron.
- **Verificado en la app real:**
  - 16 visualizaciones insertadas sin errores; Zona 14 queda deshabilitada sin cancha calibrada;
  - la flecha 01 y el enlace dibujados arrastrando;
  - las miniaturas de títulos, marcador, IDs, íconos, camisetas, flechas, polígono, mano alzada, campo, anillos y focos.
- **Pruebas:** suite completa con 39 archivos y 561 pruebas aprobadas; build aprobado.
- **De paso, sobre el cierre pendiente del 11/11:** con la ventana minimizada, el cierre que se envía al «MainWindowHandle» del proceso no llega (no aparece `CloseRequested` en `cierre.log`). Enviado a la ventana visible «Tobby Analytics», cierra bien. Ese identificador no siempre es la ventana visible: pista para corregirlo.
- **Falta:**
  - compilar la versión release y verlas en la app;
  - igualar los ajustes editables por tipo (sección de abajo);
  - la cancha calibrada y el seguimiento, que habilitan las 13 restantes y el modo 3D (llegan con el tracking).

## Resumen

- **Están las mismas 70 visualizaciones** en las mismas 9 categorías (Jugador, Dibujos, Anillos, Focos, IDs, Textos, Imágenes, Tácticas, Pizarra y radar). **Ninguna es igual** en todos los puntos.
- Las diferencias generales, de mayor a menor peso:
  1. **Sobre el césped con perspectiva (52 visualizaciones en Metrica).** Metrica apoya anillos, focos, flechas, círculos, zonas tácticas, IDs y textos 3D en la cancha calibrada (`is3d`). Tobby sólo lo hace con el texto 3D (y está deshabilitado); los anillos y focos usan un grupo inclinado a un ángulo fijo, y el resto queda plano sobre la pantalla.
  2. **Seguir a un jugador (28 visualizaciones en Metrica).** Anillos, focos, IDs, enlaces, lupa, radar, segmentos, velocidad, distancia, rastro y trayectoria se atan a un jugador seguido (`trackIds`) y se mueven con él. En Tobby quedan fijas donde se ponen: el seguimiento está pendiente.
  3. **Debajo de los jugadores (30 con diferencias).** Metrica pone casi todo lo que va en el piso debajo de los jugadores: flechas, círculos, polígonos, mano alzada, zonas tácticas, fuera de juego, tamaño de equipo, superficie. Tobby sólo lo hace con anillos, focos, radar, segmentos y velocidad.
  4. **Animaciones que faltan** (en cuántas visualizaciones):

     | Animación | Cuántas |
     |---|---|
     | Fundido de entrada | 14 |
     | Textura de entrada (la punta de flecha o la textura del aro aparecen de a poco) | 13 |
     | Fundido de salida | 10 |
     | Escala de salida | 10 |
     | Escala de entrada | 9 |
     | Textura de salida | 8 |
     | Borrado al salir (la flecha se borra en vez de desvanecerse) | 8 |
     | Deslizar al entrar y al salir (títulos, textos laterales, rectángulo 2D, cruz, tilde) | 7 |

     Además, el giro del aro del «Foco con radar» (`ringrotation`) no existe en Tobby.
  5. **Composición distinta (24).** Las visualizaciones tácticas de Metrica traen sus etiquetas y medidas armadas, y Tobby trae sólo el efecto:
     - «Tamaño de equipo»: 9 piezas en Metrica, 1 en Tobby.
     - «… con medidas»: 11 piezas en Metrica, 1 en Tobby.
     - «Fuera de juego»: 4 piezas en Metrica, 1 en Tobby.
     - «Radar con tamaño de equipo»: 11 piezas en Metrica, 3 en Tobby.

     En el sentido contrario, Tobby agrega piezas, por ejemplo puntos en los extremos de «Unión» o dos aros más en las uniones con anillos.
  6. **Tobby envuelve piezas sueltas en un grupo (13).** IDs, íconos, cruz, tilde, distancia… Metrica las deja sueltas.
  7. **Imágenes:** «Imagen» y «Cancha» son en Metrica un rectángulo con textura (con encajar al ancho, al alto o completo, desplazamiento y repetición); en Tobby son un sprite. La camiseta también cambia de pieza. La «Forma 3D» de Metrica es un rectángulo en perspectiva; la de Tobby, un cubo.
  8. **Colores distintos (58).** Tobby usa su propia paleta (turquesa `#4fd1c5`, azul pizarra `#0f172a`, amarillo `#facc15`…). Metrica usa sus colores (blanco al 80–90 %, rojo `rgba(255,47,47)`, azul `#2354ff`, negro translúcido).
  9. **Nombres:** Metrica numera («Anillo 01…08», «Flecha 01…04», «ID 01…04»); Tobby usa nombres descriptivos («Flecha punteada», «ID de equipo local»).

## Ajustes editables por tipo de dibujo

| Tipo | En Metrica y no en Tobby |
|---|---|
| Texto | Variables para insertar en el texto (velocidad, distancia, distancia recorrida, cronómetro, cuenta regresiva, datos del jugador seguido, medidas de los equipos, título, notas, etiquetas), tipo de letra, ajustarse al contenedor, mirar siempre a la cámara |
| Línea / flecha | Opacidad del borde, multiplicador de grosor, relleno (color y tipo) |
| Mano alzada | Opacidad del borde, multiplicador de grosor |
| Rectángulo | Imagen como textura, encajar (completo, ancho o alto), desplazamiento y repetición de la textura |
| Círculo | Color de relleno y de borde por separado (Tobby usa el color general) |
| Foco | Igual |
| Aro, radar, lupa, arrastrador, forma 3D | Igual o equivalente (en Tobby el ancho del aro es el «grosor») |
| Fuera de juego, tamaño de equipo | Equipo (local o visitante) y color automático. **En Tobby no son editables** |
| Superficie | Índice, colores de inicio, medio y fin, opacidades, centro, degradado, zona neutra y límites. **En Tobby no es editable** |
| Radar de cancha | Cámara 3D (posición, mirada, campo de visión), colores, jugadores, números, balón y sus tamaños. **En Tobby no es editable** |
| Todos | Marcar ajustes como favoritos (★) y volver al valor original, desde el menú de cada ajuste |

Lo que Tobby tiene y Metrica no muestra igual: el radio del círculo por eje (X e Y) y los ajustes del arrastrador agrupados con los generales.

## Qué conviene hacer primero

1. **Ir debajo de los jugadores** en flechas, círculos, polígonos, mano alzada y zonas tácticas, como en Metrica. Es poner `isChromaKey` en el catálogo; no depende de nada más.
2. **Las animaciones que faltan:** fundido y escala combinados, borrar al salir, deslizar, y la textura de entrada. Las cuatro primeras son cambios en el catálogo; la textura necesita soporte en el motor de animación.
3. **Igualar colores y nombres**, si se quiere el mismo aspecto que Metrica.
4. **Armar las tácticas completas**, con sus etiquetas y medidas.
5. **Perspectiva sobre el césped y seguir al jugador** dependen de la calibración de cancha y del seguimiento, que dejamos para el final.

## Tabla por visualización

«Igual» no aparece en ninguna: todas tienen al menos una diferencia. Los nombres de Metrica en inglés son los que no tienen traducción al español en sus archivos.

| Metrica | Tobby | Diferencias |
|---|---|---|
| 2D Rectangle | Rectángulo 2D | Le falta animación de entrada: deslizar, salida: deslizar. Colores distintos |
| 3D Shape | Forma 3D | Piezas: Metrica 1 rectángulo; Tobby 1 forma 3D. Le falta animación de salida: fundido. Agrega salida: escala. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Flecha 01 | Flecha | Le falta animación de entrada: fundido, entrada: textura, salida: borrar. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Flecha 02 | Flecha punteada | Le falta animación de entrada: fundido, entrada: textura, salida: borrar. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Flecha 03 | Flecha dinámica | Le falta animación de entrada: fundido, entrada: textura, salida: borrar. Metrica va sobre el césped con perspectiva (1 pieza(s)). Colores distintos |
| Flecha 04 | Flecha curva | Le falta animación de entrada: fundido, entrada: textura, salida: borrar. Metrica va sobre el césped con perspectiva (1 pieza(s)). Colores distintos |
| Channels | Carriles | Metrica va sobre el césped con perspectiva (5 pieza(s)). Debajo de los jugadores: Metrica 5, Tobby 0. Colores distintos |
| Circle | Círculo | Le falta animación de salida: escala. Agrega salida: fundido. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Circle Radar | Círculo con radar | Le falta animación de salida: escala. Agrega salida: fundido. Metrica va sobre el césped con perspectiva (3 pieza(s)). Debajo de los jugadores: Metrica 3, Tobby 0. Colores distintos |
| 3D Cross | Cruz | Piezas: Metrica 1 rectángulo; Tobby 2 rectángulo. Le falta animación de entrada: fundido, entrada: deslizar, salida: fundido, salida: deslizar. Agrega entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Distance | Distancia | Tobby la envuelve en 1 grupo(s) (Metrica 0). Le falta animación de salida: borrar, entrada: escala, salida: escala. Agrega salida: fundido. Metrica va sobre el césped con perspectiva (2 pieza(s)). Debajo de los jugadores: Metrica 2, Tobby 0. Metrica la ata a un jugador con seguimiento. Colores distintos |
| Dragger | Arrastrador | Le falta animación de entrada: textura, entrada: fundido, salida: arrastre, salida: fundido. Colores distintos |
| Radar 2D 01 | Radar de cancha | Colores distintos |
| Radar 2D 02 | Radar de cancha oscuro | Colores distintos |
| 2D Radar Mini | Mini radar | Colores distintos |
| Team Size Radar | Radar con tamaño de equipo | Piezas: Metrica 1 radar de cancha, 2 rectángulo, 4 texto, 1 tamaño de equipo; Tobby 1 radar de cancha, 1 tamaño de equipo. Le falta animación de entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (9 pieza(s)). Debajo de los jugadores: Metrica 9, Tobby 0. Colores distintos |
| 3D Field Radar | Radar 3D | Metrica va sobre el césped con perspectiva (1 pieza(s)). Colores distintos |
| 3D Fixed Radar | Radar 3D fijo | Metrica va sobre el césped con perspectiva (1 pieza(s)). Colores distintos |
| Freehand | Mano alzada | Le falta animación de salida: borrar. Agrega salida: fundido. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Future Trail | Trayectoria | Le falta animación de salida: fundido. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Metrica la ata a un jugador con seguimiento |
| Half-Spaces | Medios espacios | Piezas: Metrica 2 rectángulo; Tobby 5 rectángulo. Le falta animación de entrada: escala. Metrica va sobre el césped con perspectiva (2 pieza(s)). Debajo de los jugadores: Metrica 2, Tobby 0. Colores distintos |
| Icono 01 | Ícono rojo | Tobby la envuelve en 1 grupo(s) (Metrica 0). Le falta animación de entrada: fundido, salida: fundido. Colores distintos |
| Icono 02 | Ícono azul | Tobby la envuelve en 1 grupo(s) (Metrica 0). Le falta animación de entrada: fundido, salida: fundido. Colores distintos |
| ID 01 | ID de jugador | Tobby la envuelve en 1 grupo(s) (Metrica 0). Le falta animación de entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (2 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| ID 02 | ID claro | Tobby la envuelve en 1 grupo(s) (Metrica 0). Le falta animación de entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (2 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| ID 03 | ID de equipo local | Tobby la envuelve en 1 grupo(s) (Metrica 0). Metrica va sobre el césped con perspectiva (2 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| ID 04 | ID de equipo visitante | Tobby la envuelve en 1 grupo(s) (Metrica 0). Metrica va sobre el césped con perspectiva (2 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| ID + Anillo 01 | Anillo con ID | Piezas: Metrica 2 aro, 1 foco, 2 rectángulo, 1 texto; Tobby 2 aro, 1 foco, 1 rectángulo, 1 texto. Metrica va sobre el césped con perspectiva (7 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| ID + Anillo 02 | Anillo con ID azul | Tobby la envuelve en 3 grupo(s) (Metrica 2). Le falta animación de entrada: textura, salida: textura, entrada: deslizar, salida: deslizar. Metrica va sobre el césped con perspectiva (5 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Field | Cancha | Piezas: Metrica 1 rectángulo; Tobby 1 imagen |
| New Image... | Imagen | Piezas: Metrica 1 rectángulo; Tobby 1 imagen |
| Link | Unión | Piezas: Metrica 1 línea; Tobby 2 círculo, 1 línea. Le falta animación de salida: borrar. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Metrica la ata a un jugador con seguimiento. Colores distintos |
| Enlace + Anillo 01 | Unión con anillos | Piezas: Metrica 2 aro, 1 línea; Tobby 4 aro, 1 línea. Le falta animación de salida: borrar. Metrica va sobre el césped con perspectiva (4 pieza(s)). Debajo de los jugadores: Metrica 4, Tobby 6. Metrica la ata a un jugador con seguimiento. Colores distintos |
| Enlace + Anillo 02 | Unión con anillos 2 | Piezas: Metrica 2 aro, 1 radar, 1 línea; Tobby 4 aro, 1 línea. Le falta animación de entrada: textura, salida: textura. Agrega entrada: dibujar. Metrica va sobre el césped con perspectiva (5 pieza(s)). Debajo de los jugadores: Metrica 5, Tobby 6. Metrica la ata a un jugador con seguimiento. Colores distintos |
| Magnifier | Lupa | Le falta animación de entrada: fundido, salida: fundido. Metrica la ata a un jugador con seguimiento |
| Offside | Fuera de juego | Piezas: Metrica 1 fuera de juego, 1 rectángulo, 2 línea; Tobby 1 fuera de juego. Metrica va sobre el césped con perspectiva (4 pieza(s)). Debajo de los jugadores: Metrica 4, Tobby 0. Colores distintos |
| Polygon | Polígono | Le falta animación de entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Radar | Radar | Tobby la envuelve en 1 grupo(s) (Metrica 0). Debajo de los jugadores: Metrica 1, Tobby 2. Metrica la ata a un jugador con seguimiento |
| Anillo 01 | Anillo de jugador | Metrica va sobre el césped con perspectiva (4 pieza(s)). Metrica la ata a un jugador con seguimiento |
| Anillo 02 | Anillo 2 | Le falta animación de entrada: textura, salida: textura. Agrega salida: fundido. Metrica va sobre el césped con perspectiva (4 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Anillo 03 | Anillo 3 | Le falta animación de entrada: textura, salida: textura. Metrica va sobre el césped con perspectiva (3 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Anillo 04 | Anillo 4 | Le falta animación de entrada: textura, salida: textura. Metrica va sobre el césped con perspectiva (3 pieza(s)). Metrica la ata a un jugador con seguimiento |
| Anillo 05 | Anillo 5 | Le falta animación de entrada: textura, salida: textura. Metrica va sobre el césped con perspectiva (4 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Anillo 06 | Anillo 6 | Le falta animación de entrada: textura, salida: textura. Metrica va sobre el césped con perspectiva (3 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Anillo 07 | Anillo 7 | Le falta animación de entrada: textura, salida: textura. Metrica va sobre el césped con perspectiva (3 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Anillo 08 | Anillo 8 | Agrega entrada: fundido, salida: fundido. Metrica va sobre el césped con perspectiva (4 pieza(s)). Metrica la ata a un jugador con seguimiento |
| Scoreboard | Marcador | Piezas: Metrica 4 rectángulo, 4 texto; Tobby 3 rectángulo, 2 texto. Colores distintos |
| Segments | Segmentos | Tobby la envuelve en 1 grupo(s) (Metrica 0). Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 2. Metrica la ata a un jugador con seguimiento |
| Camiseta 01 | Camiseta roja | Piezas: Metrica 1 rectángulo, 1 texto; Tobby 1 imagen, 1 texto. Le falta animación de entrada: fundido. Agrega entrada: escala. Metrica va sobre el césped con perspectiva (1 pieza(s)). Colores distintos |
| Camiseta 02 | Camiseta a rayas | Piezas: Metrica 1 rectángulo, 1 texto; Tobby 1 imagen, 1 texto. Le falta animación de entrada: fundido. Agrega entrada: escala. Metrica va sobre el césped con perspectiva (1 pieza(s)). Colores distintos |
| Texto Lateral 01 | Texto lateral izquierdo | Piezas: Metrica 2 rectángulo, 1 texto; Tobby 1 rectángulo, 2 texto. Le falta animación de entrada: deslizar, salida: deslizar. Colores distintos |
| Texto Lateral 02 | Texto lateral derecho | Piezas: Metrica 2 texto, 1 rectángulo; Tobby 1 rectángulo, 2 texto. Colores distintos |
| Speed | Velocidad | Piezas: Metrica 1 rectángulo, 1 texto; Tobby 1 aro, 1 texto. Agrega entrada: fundido. Metrica va sobre el césped con perspectiva (2 pieza(s)). Debajo de los jugadores: Metrica 0, Tobby 2. Metrica la ata a un jugador con seguimiento. Colores distintos |
| Foco 01 | Foco de jugador | Tobby la envuelve en 1 grupo(s) (Metrica 0). Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 2. Metrica la ata a un jugador con seguimiento |
| Foco 02 | Foco con radar | Le falta animación de entrada: fundido, salida: fundido, bucle: giro del aro. Agrega entrada: apertura del foco, salida: apertura del foco. Metrica va sobre el césped con perspectiva (4 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Foco 03 | Foco suave | Tobby la envuelve en 1 grupo(s) (Metrica 0). Agrega entrada: fundido, salida: fundido. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 2. Metrica la ata a un jugador con seguimiento |
| Foco 04 | Foco alto | Metrica va sobre el césped con perspectiva (3 pieza(s)). Metrica la ata a un jugador con seguimiento. Colores distintos |
| Surface | Superficie | Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0 |
| Team Size Area | Tamaño de equipo | Piezas: Metrica 1 tamaño de equipo, 2 rectángulo, 4 texto; Tobby 1 tamaño de equipo. Le falta animación de entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (9 pieza(s)). Debajo de los jugadores: Metrica 9, Tobby 0. Colores distintos |
| Team Size Lines | Tamaño de equipo con medidas | Piezas: Metrica 1 tamaño de equipo, 4 línea, 4 texto; Tobby 1 tamaño de equipo. Metrica va sobre el césped con perspectiva (11 pieza(s)). Debajo de los jugadores: Metrica 11, Tobby 0. Colores distintos |
| 2D Text | Texto | Colores distintos |
| 3D Text | Texto 3D | Le falta animación de entrada: escala, salida: escala. Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Thirds | Tercios | Metrica va sobre el césped con perspectiva (3 pieza(s)). Debajo de los jugadores: Metrica 3, Tobby 0. Colores distintos |
| 3D Tick | Tilde | Piezas: Metrica 1 rectángulo; Tobby 2 rectángulo. Le falta animación de entrada: fundido, entrada: deslizar, salida: fundido, salida: deslizar. Agrega entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Colores distintos |
| Cronómetro 01 | Cronómetro | Piezas: Metrica 1 rectángulo, 1 texto; Tobby 1 texto. Colores distintos |
| Cronómetro 02 | Cuenta regresiva | Tobby la envuelve en 1 grupo(s) (Metrica 0). Colores distintos |
| Título 01 | Título | Piezas: Metrica 3 rectángulo, 2 texto; Tobby 2 rectángulo, 2 texto. Le falta animación de entrada: deslizar, salida: deslizar. Colores distintos |
| Título 02 | Título rojo | Piezas: Metrica 1 rectángulo, 1 texto; Tobby 2 rectángulo, 2 texto. Le falta animación de entrada: deslizar, salida: deslizar. Colores distintos |
| Trace | Rastro | Le falta animación de entrada: fundido, salida: fundido. Agrega salida: borrar. Metrica va sobre el césped con perspectiva (1 pieza(s)). Debajo de los jugadores: Metrica 1, Tobby 0. Metrica la ata a un jugador con seguimiento. Colores distintos |
| Zone 14 | Zona 14 | Piezas: Metrica 2 rectángulo; Tobby 1 rectángulo. Le falta animación de entrada: escala, salida: escala. Metrica va sobre el césped con perspectiva (2 pieza(s)). Debajo de los jugadores: Metrica 2, Tobby 0. Colores distintos |

## Figuras iguales a Metrica (2026-11-12, tarde)

Causa de fondo: los dibujos de Tobby eran una aproximación propia, no la geometría de Metrica.

- **Líneas y flechas**:
  - Ancho al doble: Metrica usa 0,01 a cada lado por unidad de `widthMultiplier`.
  - La punta mide un largo fijo (0,015), su base es `arrowMultiplier` anchos de línea y termina en el último punto, sin sobresalir.
  - Las flechas "dinámicas" son chevrones seguidos.
  - Guiones con hueco fijo de 0,0075.
  - Sombreado: más oscuras al inicio y con un brillo que recorre la línea según el tiempo del video.
  - `edgeOpacity` desvanece los extremos (no el borde a lo ancho), y sin punta también el final.
  - Sombra negra al 25 %.
- **Mano alzada**: brillo y aparición desde `tOpacity` como Metrica, con el tiempo del video y sin reloj propio.
- **Aros**:
  - Ancho al doble (0,05 × 2 por unidad), con relieve de 0,025 × `height` que no se escala con el radio.
  - Arcos de 32 puntos en sentido horario, con tapas en los extremos.
  - Más oscuros al inicio de cada arco; en 3D los costados quedan en sombra.
- **Rellenos**:
  - El giro va en radianes; el editor lo muestra en grados.
  - Rayas y cuadros suaves que avanzan con el tiempo, y un brillo que cruza el relleno.
- **Borde del círculo**: lleva el reflejo blanco arriba y abajo, como Metrica.
- **Catálogo**: en cada categoría, el mismo orden que Metrica (`categoryOrder`).
- **Miniaturas**:
  - Fondo negro.
  - Líneas de muestra horizontales de 0,16 que salen desde el anillo.
  - Polígono cerrado.
  - Focos con la misma cámara: el aro abajo y la columna subiendo.
- **Pendiente**:
  - Las miniaturas de Metrica son fotos fijas tomadas desde una cámara 3D sobre una cancha, y las de Tobby se dibujan en vivo en 2D. Por eso radar, segmentos y distancia se ven de otro ángulo. Distancia muestra el texto "25.6 m" sólo con la cancha calibrada.
  - La luz 3D del aro es una aproximación; no se probó con cancha calibrada.
- **Verificación en la app compilada** (`main-LKU5WQIK.js`):
  - Las 70 miniaturas, lado a lado con las de Metrica.
  - El orden de las 9 categorías es igual al de Metrica.
  - Una flecha y un enlace dibujados con el ratón sobre el video.
  - Coinciden aros, focos, enlaces, flechas 1 a 4, polígono, círculo, íconos, camisetas y títulos.
- **Diferencias que quedan sólo en las miniaturas**:
  - La fuente Impact.
  - El ángulo de cámara en radar y segmentos.
  - Lupa y arrastrador muestran video real en Metrica.
  - Distancia y velocidad necesitan seguimiento.
  - El cronómetro muestra 12:00 en Metrica porque es una foto de otro momento; `%timer%` funciona igual.
  - "ID 03" no generó miniatura en el script de captura; queda por revisar.

## Fuentes, miniaturas y visualizaciones con seguimiento (2026-11-12, noche)

- **Fuentes del sistema**:
  - `text/system-fonts.ts` es un registro chico, sin three.js, para no inflar el arranque.
  - `main.ts` le da el comando `system_fonts` (Rust) y `convertFileSrc`.
  - Las fuentes se buscan una vez, recién cuando un texto pide una que no es Inter, y mientras tanto se dibuja con Inter.
  - `impact|regular` usa la Impact de Windows. Las miniaturas leen la fuente (`prepareFont`) antes de dibujar.
  - Verificado en la app compilada; también aplica a la exportación, que dibuja desde el frontend.
- **Línea con piezas colgadas**, como la referencia: lo que cuelga de una línea va en el punto del largo que pide el anclaje X, corrido 2 × 0,01 × ancho × anclaje Y y girado con la línea. Así el texto de Distancia queda en el medio.
- **Distancia**: se dibuja con el ratón como en la referencia, y su texto se agrega colgado de la línea (`takeDrawingCompanions`). Sin cancha calibrada muestra «0.0 m», igual que la referencia.
- **Tamaño de equipo y fuera de juego**, como los controladores de la referencia (`team-size.controller`, `offside.controller`). En cada cuadro, el renderer padre ubica las piezas del preset según `metadata`:
  - Tamaño de equipo: los grupos van al centro de cada equipo, el rectángulo toma su tamaño, las líneas van por los lados y los textos al lado de cada línea. Con `team` en «away», los textos cambian de equipo.
  - Fuera de juego: las líneas van en el último defensor y en el atacante más adelantado (con color automático), y el degradado va desde la defensa hasta el arco, sólo sin fuera de juego.
  - Sin datos, las piezas se esconden con `setSuppressed`, que no pelea con la visibilidad por tiempo.
  - Ya no dibujan figuras propias.
- **Forma plana con degradado**, como la referencia: `alpha × (1 − u)^fade`.
- **Miniaturas**:
  - Inclinación de 64° para lo que en el video va a 75°.
  - Lo fijo en la cancha usa su giro 3D, con la raíz a 52°.
  - Lupa y arrastrador usan una cancha de muestra dibujada por Tobby (`media/sample-pitch.ts`), con la textura sin decodificar como la de un video.
  - Seguimiento de muestra: equipos de unos 25 × 13 m y un recorrido para rastro y trayectoria futura.
- **Pendiente**:
  - El Radar de Tamaño de Equipo dentro del tablero todavía no ubica sus piezas en el tablero.
  - Falta un selector de familia de fuente en el editor.
  - El orden de dibujo entre los rectángulos de los equipos (la referencia sube el más chico) no se portó.
  - La miniatura «ID 03» no salió en el script de captura.
  - Con el seguimiento real, `TrackingOverlaySource` debe dar `getTeamBounds` en coordenadas de cancha, `getFieldHeight` (alto relativo) y `getFieldLength` (metros).

## Verificación de funcionamiento contra la referencia: grupo A corregido (2026-11-12)

- **Rastro y trayectoria futura**: se dibuja todo el recorrido del tiempo de la estela (al revés en el rastro) y `tOpacity` esconde lo que no corresponde según dónde está el jugador (`trailProgress`, `visibleFrom`). Se pinta como la mano alzada y la flecha de la trayectoria futura pide `arrowMultiplier ≥ 1`.
- **Forma que se ajusta al texto** (`fitParentBounds`): con la opción, la forma plana de la que cuelga el texto estira su contenedor para abarcarlo, sin achicarse, con un 5 % de margen y corrida según su anclaje (`ShapePlanarRenderer.fitToContent`). Se recalcula al armar el texto y al cambiar de padre o de opción.
- **Lupa**: el shader de la referencia. Toma ±`zoom` (el doble de área que antes), tiene un borde centrado en el radio con `pow(…, 10)` y una sombra corrida 0,01 fija (en la referencia no se puede editar).
- **Formas planas**:
  - Vértices de la referencia: `0,5·sen` y `0,5·cos`; el triángulo empieza en 0 y el hexágono en 90°, con las puntas a los costados.
  - Redondeo de esquinas `min(0,5; radio × 0,5 / ancho)`.
  - La forma se centra por su caja.
- **Mano alzada**: tramos cuadráticos entre puntos medios con el control en el medio de la curva, como `adaptive-quadratic-curve` en la referencia (`smoothFreehand`).
- **Radar con tamaño de equipo**: en la app funciona como la referencia (el radar toma las anotaciones 3D en «radar-only»). La miniatura, en 2D y sin cancha, muestra sólo el radar.
- **Se dibujan con el ratón**, como en la referencia: Rectángulo 2D, Forma 3D (forma plana sin tamaño), Círculo (sin radio) y Arrastrador (sin puntos). Antes se insertaban con tamaño 0 y no se veían. Nueva imagen sigue pidiendo primero el archivo.
- **Miniaturas**: tamaño de muestra para rectángulos y círculos; sólo se inclina como la cancha lo que es 3D y fijo en ella (la lupa vuelve a ser redonda).
- **Verificado en la app compilada** (`main-WOMU373K.js`): las miniaturas, y el rectángulo, el círculo y la mano alzada dibujados con el ratón sobre el video. Pasan 569 pruebas.
- **Quedan** los grupos B (ajustes editables) y C (transiciones) de la lista, y lo que espera al seguimiento.

## Segunda verificación de funcionamiento: 6 diferencias corregidas (2026-11-13)

1. **Líneas de varios puntos y polígono por tramos**, como la referencia: cada lado tiene su curva, su inicio oscuro, sus extremos desvanecidos, guiones (con su largo por vértice: `segmentLength`, `segmentDashEnd`), punta y sombra. La mano alzada y las estelas siguen siendo una sola curva.
2. **Arrastrador**:
   - La zona va alrededor de la posición de la pieza y mide `0,03 × sf` del ancho por `0,08 × sf × proporción` del alto; la copia mide `×4,2` y `×2`.
   - El color del césped sale de 64 cajas por luminancia, tono y luminosidad, y se toma la más llena (como `colorgram` en la referencia).
   - En el origen, el jugador se tapa con el color del césped y queda `sourceOpacity` de él.
   - El césped se vuelve a medir si cambia la posición o la escala.
   - No se copió el error de la referencia que usa la X del inicio como Y durante la transición.
3. **Unidades en los textos**: los `default-` usan las unidades elegidas en los ajustes (`getUnits`), tanto en pantalla como al exportar.
4. **Opacidad del grupo**: la opción se multiplica por la opacidad de las transiciones (`refreshOpacity`).
5. **Línea 3D**: la altura del arco y el grosor se multiplican por la proporción de la cancha (1 sin calibración), y la sombra se corre 0,0025 en unidades de cancha.
6. **Textos sin datos** como la referencia: «Name», «Title», «Notes», «Tags», y «0.0» en velocidad y distancia.

Verificado en la app compilada (`main-TIS74XOC.js`). Pasan 572 pruebas.

## Panel «Configuración de Elemento» (2026-11-13)

Reemplaza al inspector anterior («Propiedades del dibujo»). Las definiciones
se importan de la referencia con `tools/import-metrica-element-settings.cjs`
(20 tipos, mismas pestañas, secciones, controles, rangos, unidades y
etiquetas en español) y el comportamiento de cada control está en
`element-settings.rules.ts` (todas las reglas de la referencia, una prueba
verifica que no falte ninguna).

- Pestañas ★ (favoritos), Todo, Editar, Componentes, Tracking, Efectos; con
  componentes, «Componentes» muestra la sección de cada uno.
- Secciones con color (verde sin componentes, violeta con componentes,
  turquesa grupo enlazado/estándar), check que habilita sus controles,
  ayuda con enlaces, botón «Ajustes...» y menú (⋮ o clic derecho):
  Reiniciar (valores originales), Añadir/Eliminar de Favoritos y lo propio
  (bloquear en canvas, convertir grupo, ajustar tamaño, insertar variables).
- Unidades como la referencia: pt, %, °, s. Rotación 2D/3D según el dibujo.
- Variables de texto: una sección por variable que reescribe el texto.
- Efectos: catálogo de transiciones por tipo y editor de cada una
  (duración; en bucle periodo, amplitud y desplazamiento; posición,
  rotación, escala, halo, anillo, contorno, cámara y destello).
- Favoritos de las visualizaciones del catálogo se copian al insertarlas;
  los grupos simples se insertan como grupos estándar.
- Arreglos de efectos: bucle con desplazamiento ± amplitud (los giros iban
  ~6× más rápidos), ancho de anillo y fundido de halo con su intensidad,
  contorno de forma y posición de cámara del radar (no existían), giro en
  bucle con vueltas no enteras va y vuelve.
- 9 destellos nuevos con arte propio (`tools/make-visualization-images.py`).
- Agregar/quitar puntos pasó al menú de la lista «Dibujos» (› Puntos).

Pendiente (necesita calibración o tracking): perspectiva 3D, jugadores,
superficies, medidas de equipo y ajustes de tracking de campo.
