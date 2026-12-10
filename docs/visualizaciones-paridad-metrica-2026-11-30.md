# Visualizaciones: comparación funcional y física frente a Metrica

Fecha de revisión: 2026-11-30

## Conclusión

Tobby contiene las 70 visualizaciones de referencia, en las mismas nueve categorías y con la misma composición, jerarquía, opciones, colores y transiciones de los layouts analizados de Metrica. Eso no significa que las 70 tengan todavía paridad funcional y visual completa.

El resultado de esta auditoría es:

- 70/70 presets existen y se pueden construir.
- 57 no exigen tracking ni calibración para insertarse.
- 9 exigen calibración de cancha.
- 4 exigen tracking de jugadores y calibración.
- Los renderizadores y la infraestructura pasan 363 pruebas en 17 archivos.
- El build de producción compila.
- Los cuatro defectos funcionales detectados quedaron corregidos: radares conectados, métricas físicas, escala relativa al jugador y segundo último defensor en fuera de juego.
- La apariencia está muy cerca en geometría, colores y composición porque usa los mismos parámetros, pero no está demostrada píxel a píxel. Tobby usa renderizadores y recursos propios.

El motor de visualizaciones ya tiene paridad funcional demostrada en código para las familias estudiadas. No se declara igualdad píxel a píxel: Tobby usa shaders y recursos propios, y todavía requiere la sesión visual final con los mismos clips. El balón sólo aparece si la fuente de tracking ofrece `ballAt`; el modelo actual de jugadores/árbitros aún no detecta balón.

## Correcciones aplicadas después de la auditoría

- `FieldRadarRenderer` recibe automáticamente jugadores, equipos, dorsales y balón desde el contexto común de reproducción/exportación.
- Velocidad, distancia entre jugadores y distancia recorrida se calculan en metros sobre la calibración. La velocidad usa una ventana estable y el recorrido no une pérdidas de tracking.
- Círculos, formas planas, IDs, anillos, halos y radares aplican el ancho de la caja y el factor de perspectiva de la referencia; `offsetWidth` ya es funcional.
- Fuera de juego usa jugadores individuales, segundo último defensor, mitad contraria y balón cuando existe. Conserva el cálculo antiguo sólo como respaldo para fuentes históricas sin jugadores individuales.
- `nSegments` explícito controla las flechas dinámicas; con cero se conserva el cálculo automático por largo, ancho y altura usado por la referencia.
- Existe una regresión integral que construye los 70 presets con datos dinámicos y rechaza transformaciones o geometrías no finitas.
- Surface se carga desde el media en el mismo `PlaybackCanvasController` que usa la exportación; parser, caché, búsqueda temporal, shader y selector tienen pruebas.

## Qué se comparó

Se compararon:

1. Los 70 presets de `visualization-catalog.data.ts` contra los nueve layouts y las 69 miniaturas embebidas de Metrica. Metrica no trae miniatura embebida para `Superficie`.
2. Los renderizadores de geometría, texto, imágenes, campo, anillos, halos, radar, lupa, arrastre, estelas, fuera de juego, tamaño de equipo y superficie.
3. La conexión entre el reproductor y los datos reales de calibración y tracking.
4. Edición, selección, cambio de tamaño, grupos, transiciones, chroma key y exportación.
5. La apariencia física: forma, proporción, grosor, color, opacidad, profundidad, perspectiva, oclusión, escala, animación y encuadre.

## Leyenda

- **Cubierta**: implementación y pruebas respaldan el comportamiento principal. Falta una comparación píxel a píxel para poder decir «idéntica».
- **Cubierta con diseño propio**: misma función, pero recursos gráficos de Tobby; no se busca copiar la imagen de Metrica.
- **Parcial**: existe y funciona una parte, pero hay una diferencia funcional concreta o falta una prueba real imprescindible.
- **No funcional con datos reales**: el preset aparece, pero el dato dinámico principal no está conectado.

## Revisión de las 70 visualizaciones

| # | Visualización | Dependencia | Estado | Comparación funcional y física |
|---:|---|---|---|---|
| 1 | Radar 2D 01 | Ninguna obligatoria | Cubierta; balón condicionado a su modelo | Cancha, jugadores, equipos, dorsales y actualización temporal están conectados. El balón se muestra cuando `ballAt` entrega una posición. |
| 2 | Radar 2D 02 | Ninguna obligatoria | Cubierta; balón condicionado a su modelo | Misma función que Radar 2D 01 con variante transparente y escala propia. |
| 3 | Mini-Radar 2D | Ninguna obligatoria | Cubierta; balón condicionado a su modelo | Encuadre, geometría, jugadores y dorsales funcionan. |
| 4 | Radar de Campo 3D | Calibración | Cubierta en código | Usa cámara calibrada y jugadores proyectados; los huecos de calibración ocultan correctamente el 3D. Falta la comparación visual final. |
| 5 | Radar de Tamaño de Equipo | Tracking + calibración | Cubierta en código | Radar, jugadores y áreas de ambos equipos comparten la fuente táctica real. |
| 6 | Radar 3D Fijo | Calibración | Cubierta en código | Cámara virtual, cancha y jugadores están implementados; falta únicamente QA visual comparativa. |
| 7 | Forma 3D | Calibración al usar 3D | Cubierta | Se crea y se proyecta en la cancha; selección y escala funcionan. Falta comparación visual directa de perspectiva, profundidad y oclusión. El rectángulo cian es el control de edición, no la figura exportada. |
| 8 | Rectángulo 2D | Ninguna | Cubierta | Relleno, borde, opacidad, esquinas y redimensionado están probados. |
| 9 | Círculo | Ninguna | Cubierta | Radio X/Y, borde, relleno, escala y edición están probados. |
| 10 | Radar con Círculo | Ninguna | Cubierta | Grupo, círculo y barrido se componen y animan. Falta ajuste visual fino del shader contra una captura directa. |
| 11 | Flecha 01 | Ninguna | Cubierta | Geometría, punta, ancho, color, transición y edición por extremos están cubiertos. |
| 12 | Flecha 02 | Ninguna | Cubierta | Variante de estilo cubierta por el mismo renderer y parámetros importados. |
| 13 | Flecha 03 | Ninguna | Cubierta | Variante de estilo cubierta; falta regresión por imagen para grosor/antialiasing exactos. |
| 14 | Flecha 04 | Ninguna | Cubierta | Variante de estilo cubierta; curvas y flechas dinámicas están implementadas. |
| 15 | Polígono | Ninguna | Cubierta | Dibujo por puntos, cierre, relleno, borde y edición de vértices funcionan. |
| 16 | Mano Alzada | Ninguna | Cubierta | Gesto, suavizado, línea y movimiento completo funcionan. `nSegments` de Metrica no se respeta explícitamente; Tobby usa su propia teselación adaptativa. |
| 17 | ID 01 | Tracking opcional | Cubierta | Estático y ligado a jugador; el fondo usa `offsetWidth`, ancho de caja y perspectiva. |
| 18 | ID 02 | Tracking opcional | Cubierta | Misma escala física corregida que ID 01. |
| 19 | ID 03 | Tracking opcional | Cubierta | Misma escala física corregida que ID 01. |
| 20 | ID 04 | Tracking opcional | Cubierta | Misma escala física corregida que ID 01. |
| 21 | Nueva Imagen... | Archivo del usuario | Cubierta con diseño propio | Selecciona archivo y lo dibuja. Debe probarse imagen grande, alfa, GIF y archivo ausente. |
| 22 | Campo | Ninguna | Cubierta con diseño propio | Usa el SVG propio de Tobby; función equivalente, apariencia intencionalmente no idéntica. |
| 23 | Icono 01 | Ninguna | Cubierta | Composición círculo/texto cubierta. |
| 24 | Icono 02 | Ninguna | Cubierta | Composición círculo/texto cubierta. |
| 25 | Camiseta 01 | Tracking opcional | Cubierta con diseño propio | Usa recurso propio y escala basada en la caja del jugador. |
| 26 | Camiseta 02 | Tracking opcional | Cubierta con diseño propio | Igual que Camiseta 01. |
| 27 | Marca 3D | Calibración al usar 3D | Cubierta con diseño propio | Recurso propio, proyección 3D disponible. Falta QA de oclusión con jugador real. |
| 28 | Cruz 3D | Calibración al usar 3D | Cubierta con diseño propio | Recurso propio, proyección 3D disponible. Falta QA de oclusión con jugador real. |
| 29 | Anillo 01 | Tracking opcional | Cubierta | Arcos, huecos, radio, ancho, grosor, halo y transiciones están probados. Falta comparación física de iluminación y antialiasing. |
| 30 | Foco 01 | Tracking opcional | Cubierta | Aro y columna de luz están implementados. La forma es equivalente; el shader es una reimplementación propia y requiere ajuste visual directo. |
| 31 | Enlace | Tracking de dos jugadores opcional | Cubierta | La línea puede unir dos tracks y ocultarse si falta alguno. |
| 32 | ID + Anillo 01 | Tracking opcional | Cubierta | Composición y escala conjunta según el ancho del jugador. |
| 33 | Enlace + Anillo 01 | Tracking opcional | Cubierta | Grupo, enlace y anillo se duplican/unifican por tracks. |
| 34 | Lupa | Vídeo | Cubierta | Usa la textura del vídeo, zoom, radio, borde, sombra y redimensionado por esquinas. Fue observada en la app. Falta comparación visual de filtro de escalado y borde. |
| 35 | Rastro | Tracking + calibración | Cubierta en código | Recorrido, recorte temporal, suavizado, simplificación y desvanecido pasan pruebas dinámicas. |
| 36 | Trayecto Futuro | Tracking + calibración | Cubierta en código | Recorrido futuro, flecha y densidad dinámica/explicita de segmentos están cubiertos. |
| 37 | Distancia | Tracking + calibración | Cubierta | Línea y valor en metros usan las posiciones calibradas de ambos jugadores. |
| 38 | Arrastre | Vídeo | Cubierta | Recorte, fantasma, destino, chroma del césped y movimiento están probados con vídeo simulado. Falta validar físicamente césped real, sombras, uniformes verdes y 1080p/4K. |
| 39 | Radar | Tracking opcional | Cubierta | Cuarto de círculo, degradado y giro en bucle funcionan. Falta ajuste visual fino del shader. |
| 40 | Segmentos | Tracking opcional | Cubierta | Anillo segmentado, huecos y transiciones funcionan. |
| 41 | Velocidad | Tracking + calibración | Cubierta | El texto recibe velocidad calibrada en m/s y la convierte a km/h o mph. |
| 42 | Anillo 02 | Tracking opcional | Cubierta | Círculo, anillo y halo se componen; parámetros importados. |
| 43 | Anillo 03 | Tracking opcional | Cubierta | Anillo y halo cubiertos. |
| 44 | Anillo 04 | Tracking opcional | Cubierta | Anillo y radar cubiertos. |
| 45 | Anillo 05 | Tracking opcional | Cubierta | Halo y anillo cubiertos. |
| 46 | Anillo 06 | Tracking opcional | Cubierta | Anillo simple cubierto. |
| 47 | Anillo 07 | Tracking opcional | Cubierta | Anillo simple cubierto. |
| 48 | Anillo 08 | Tracking opcional | Cubierta | Halo y anillo cubiertos. |
| 49 | ID + Anillo 02 | Tracking opcional | Cubierta | Composición y escala según la caja del jugador. |
| 50 | Enlace + Anillo 02 | Tracking opcional | Cubierta | Anillo, radar y enlace cubiertos. |
| 51 | Foco 02 | Tracking opcional | Cubierta | Halo, radar y anillo se componen. Falta comparación física directa del brillo. |
| 52 | Foco 03 | Tracking opcional | Cubierta | Halo cubierto. Falta comparación física directa del brillo. |
| 53 | Foco 04 | Tracking opcional | Cubierta | Grupo de halos cubierto. Falta comparación física directa del brillo. |
| 54 | Líneas de Tamaño de Equipo | Tracking + calibración | Parcial hasta QA real | Calcula rectángulos, largo/ancho y textos para ambos equipos. Los tests simulados pasan; no se completó una observación en la app con datos reales. |
| 55 | Área de Tamaño de Equipo | Tracking + calibración | Parcial hasta QA real | Calcula y dibuja las dos áreas con textos. Los tests simulados pasan; falta QA real y exportación. |
| 56 | Fuera de Juego | Tracking + calibración | Cubierta con condición | Usa segundo último rival, atacante, mitad contraria y balón cuando existe. Sin detector de balón funciona con la línea de defensa; la dirección conserva la orientación local→derecha del preset de referencia. |
| 57 | Canales | Calibración | Cubierta, QA física pendiente | Misma composición y medidas del preset; se proyecta con la cámara calibrada. Falta comparar alineación durante paneo/zoom y exportación. |
| 58 | Espacios Medios | Calibración | Cubierta, QA física pendiente | Igual que Canales. |
| 59 | Zona 14 | Calibración | Cubierta, QA física pendiente | Las dos zonas y sus colores están importados; falta comparación física sobre varios planos. |
| 60 | Tercios | Calibración | Cubierta, QA física pendiente | Los tres tercios están importados y proyectados; falta prueba de deriva y cortes. |
| 61 | Superficie | Calibración + archivo de superficie | Cubierta en código | Parser `.srf`, caché, selector, shader bicúbico, colores, límites, reproducción y ruta compartida de exportación están conectados. Falta conservar un archivo real como fixture visual permanente. |
| 62 | Texto 2D | Ninguna | Cubierta | Fuente, estilo, contorno, alineación, ancla y variables básicas funcionan. El rasterizado de fuente puede diferir físicamente. |
| 63 | Texto 3D | Calibración al usar 3D | Cubierta, QA física pendiente | Billboard/orientación y proyección existen; falta comparación física sobre cámara calibrada y oclusión. |
| 64 | Título 01 | Ninguna | Cubierta con diseño propio | Jerarquía, ajuste de forma al texto y transiciones funcionan; usa logo propio. |
| 65 | Título 02 | Ninguna | Cubierta | Forma y texto funcionan; falta regresión por imagen para tipografía exacta. |
| 66 | Cronómetro 01 | Ninguna | Cubierta | `%timer%` y cuenta regresiva se actualizan con decimales y offsets. |
| 67 | Cronómetro 02 | Ninguna | Cubierta | Igual que Cronómetro 01 con otro diseño. |
| 68 | Marcador | Ninguna | Cubierta | Grupo, textos, formas y cronómetro se dibujan. No existe aún una fuente automática de marcador del partido; los nombres/goles se editan como texto. |
| 69 | Texto Lateral 01 | Ninguna | Cubierta con diseño propio | Composición, forma, texto y logo propio funcionan. |
| 70 | Texto Lateral 02 | Ninguna | Cubierta con diseño propio | Dos textos y logo propio funcionan. |

## Diferencias transversales que permanecen

### 1. Detector de balón

La interfaz `ballAt` ya alimenta radar y fuera de juego, pero los pesos actuales detectan jugadores y árbitros, no balón. Hasta entrenar/conectar ese modelo, el balón se oculta y el fuera de juego usa el segundo último defensor sin referencia de balón.

### 2. Curvas y estelas

Tobby conserva teselación adaptativa para las curvas normales. En flechas dinámicas, `nSegments > 0` fija los chevrones y cero calcula la cantidad por largo, ancho y altura como la referencia. El antialiasing puede variar por ser un renderer propio.

### 3. Recursos gráficos y fuentes

Tobby reemplaza imágenes y logotipos de Metrica con recursos propios. Es lo correcto para una aplicación nueva. La función se conserva, pero no debe esperarse igualdad de píxeles. Las fuentes del sistema y Troika también pueden producir métricas y antialiasing diferentes.

### 4. Oclusión y chroma key

Tobby puede volver a dibujar el vídeo sobre las anotaciones usando colores de chroma key. Falta validar con iluminación, uniformes, sombras, compresión y césped reales. Sin una clave correcta, una figura 3D puede aparecer encima de un jugador cuando debería quedar detrás.

### 5. Reproducción frente a exportación

La exportación usa el mismo controlador, carga tracking y calibración y por eso debería conservar la composición. Todavía no hay pruebas de regresión por imagen que comparen un cuadro del lienzo con el mismo cuadro exportado para cada familia dinámica.

## Plan de mejora priorizado

### P0 — paridad funcional (completada en el motor)

1. Hecho: adaptador `RadarTrackSource` compartido por reproducción y exportación.
2. Hecho en infraestructura: el balón se dibuja sólo cuando `ballAt` existe; el entrenamiento del detector queda en el bloque de modelos.
3. Hecho: `speed`, `distance` y `distanceCovered` sobre posiciones calibradas.
4. Hecho: `offsetWidth` y factor de perspectiva aplicados a las familias ligadas a jugadores.
5. Hecho: estado por cuadro con jugadores ordenados, segundo último rival, mitad contraria y balón opcional.

### P1 — paridad física

6. Parcial: los 70 presets tienen regresión estructural/física; sigue pendiente automatizar capturas comparables a las miniaturas.
7. Hecho en pruebas de renderer y fuentes simuladas; falta conservar un clip real pequeño como fixture redistribuible.
8. Hecho: `nSegments` controla las flechas dinámicas y cero conserva densidad automática.
9. Validar una superficie real en reproducción, búsqueda temporal, cambio de media y exportación.
10. Ajustar shaders de halo, radar, anillo, forma y chroma con comparaciones de imagen, especialmente antialiasing, brillo y bordes.
11. Probar las visualizaciones 3D durante paneo, zoom, cortes y huecos de calibración; nunca conservar una cámara obsoleta.

### P2 — robustez y rendimiento

12. Comparar cuadro del lienzo contra cuadro exportado para cada renderer dinámico.
13. Probar 1080p y 4K con 1, 10 y 50 visualizaciones simultáneas, GPU y CPU, incluyendo un equipo de 4 GB.
14. Añadir escenarios de tracking perdido, jugador oculto, cambio de identidad, track interpolado y equipo incompleto.
15. Hacer una sesión manual final en ventana, pantalla completa y segunda pantalla.

## Verificación ejecutada

- `npm test -- --watch=false --include='src/app/core/services/rendering/**/*.spec.ts' --include='src/app/core/services/visualization-scene-context.spec.ts'`
- 17 archivos aprobados.
- 363 pruebas aprobadas.
- `npm run build`
  - Compilación aprobada.
  - Advertencias de presupuesto de bundle/CSS, sin error de compilación.
- Inspección de las 70 definiciones del catálogo y de las 69 miniaturas embebidas de Metrica.
- Inspección de conexiones reales de tracking, calibración, superficie y exportación.

## Límite de esta conclusión

No se realizó una comparación directa dentro de una sesión de Metrica con el mismo proyecto, y la ventana de Tobby estaba minimizada durante la última observación física. Por eso el informe no declara igualdad de píxeles. Las diferencias funcionales anteriores sí están demostradas directamente por el código; los puntos marcados como «QA física pendiente» requieren el banco visual propuesto.
