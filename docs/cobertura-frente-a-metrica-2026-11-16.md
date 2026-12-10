# Cobertura de Tobby frente a Metrica · 16 de noviembre de 2026

Revisión del código actual de Tobby contra el de Metrica Nexus (`metrica-nexus-research/reconstructed`). Reemplaza, como foto general, a [lo-que-falta-2026-11-11.md](lo-que-falta-2026-11-11.md), que quedó desactualizado.

## Cómo se hizo y qué límites tiene

Se usaron como índice las listas que el propio código de Metrica declara:

- los 130 atajos de teclado (`shortcut-actions.model.ts`);
- los comandos del menú nativo (`window.<menú>.on.<comando>`, 29 comandos);
- las 1333 claves de texto de la interfaz (`play.<área>.…`), que nombran cada función visible;
- las 16 ventanas de `single-instance-popup` y las carpetas de pantallas y servicios.

Cada entrada se buscó en Tobby por dos vías: el identificador y la etiqueta en español que ve el usuario. La segunda resultó la fiable: la búsqueda por identificador dio falsos negativos, porque Tobby nombra las cosas distinto.

Límites:

- **Es una revisión de presencia, no de comportamiento.** «Cubierto» significa que la función existe y está expuesta en la interfaz. No se comprobó que se comporte igual que en Metrica, salvo donde se indica.
- **No se abrieron las dos apps lado a lado.**
- «Falta» significa que no se encontró ni el identificador ni una etiqueta; puede existir con un nombre que no se buscó.
- El tamaño en líneas se da como orientación; Tobby reparte el código de otra manera (por ejemplo, tres pantallas de exportación de Metrica son un panel en Tobby).

## Verificación vigente del documento · 16 de noviembre de 2026

Se volvió a comprobar el árbol actual, las conexiones con la interfaz y las pruebas. Las secciones «Cubierto» y «Parcial» conservan el detalle del informe; esta tabla manda cuando una afirmación histórica entre en conflicto con una corrección posterior.

| Área | Veredicto actual | Evidencia y límite real |
|---|---|---|
| Organizador | Confirmado | Las pruebas cubren navegación, edición, duplicar, portapapeles, menús, vídeo, importar contenedor, fondos y exportar. explorador y pestañas de proyecto ya están |
| Línea de tiempo de codificación | Confirmada en código y pruebas | Eventos, filas, fusiones, selección, menús y guardado como clips tienen pruebas. No se repitió manualmente cada entrada del menú |
| Línea de tiempo de dibujos | Confirmada sin tracking | Gestos, puntos, agrupación, orden, pausas, intervalos, presets, propiedades y transiciones tienen pruebas automatizadas |
| Reproductor | Confirmado | Transporte, límites, velocidades, reversa, sincronización, segunda pantalla y menú contextual tienen pruebas. La segunda pantalla reproduce sin audio propio por diseño |
| Exportar | Confirmado | Panel, preflight, cola y navegación al origen pasan pruebas; Rust prueba vídeo real, audio, dibujos, pausas, HEVC, bitrate manual y argumentos de hardware |
| Live con vídeo | Implementado; QA manual pendiente | El servicio y el panel pasan pruebas. Las 6 pruebas Rust de cámara, micrófono, URL y RTMP están ignoradas porque requieren hardware o red real |
| Live sin vídeo | Confirmado | Reloj simulado, pausa, cierre, recuperación y arranque desde el panel sin diálogo de archivo pasan pruebas |
| Visualizaciones | 70 presets y 9 categorías confirmados | Las pruebas validan estructura, orden, inserción y requisitos: 4 necesitan tracking y 9 cancha calibrada |
| Presentación (Showcase) | Confirmada | Recorre playlists con anterior/siguiente y avance automático opcional; anotaciones efímeras por clip, limpieza segura, presets propios, zoom/cámara, atajos de sala, pantalla completa y segunda pantalla. Prueba prolongada de 300 clips |
| Importar y exportar presets | Confirmado | `.tbbpreset` exporta todos los presets o un grupo, incrusta una sola copia de cada imagen externa y la extrae a almacenamiento administrado por Tobby; al importar asigna ids nuevos, conserva grupos y no pisa los existentes |
| Catálogo y ajustes | Decisión técnica aceptada | `tools/import-metrica-visualizations.cjs` y `tools/import-metrica-element-settings.cjs` reutilizan la estructura de piezas, opciones, rangos y animaciones para conservar compatibilidad funcional. El arte y la identidad visual se sustituyen por recursos propios de Tobby |
| Panel de codificación | Confirmado | Disposición, tamaño, selección, duplicado, alineación, vínculos visibles/ocultos, activación, zoom y fondo persistentes, imágenes y tres plantillas propias tienen pruebas. La fuente sigue la secuencia del reproductor de codificación |
| Atajos | Parcial | El modelo conserva las 130 acciones de referencia y existen manejadores para reproducción, organizador, tabla, clips y algunas acciones de timeline. El «65 de 130» es un recuento histórico y no se usa como garantía exacta sin una prueba que enumere el registro en ejecución |
| Idioma | Parcial | `LanguageService` se usa en componentes base, pero no hay selector y la mayor parte de la interfaz continúa escrita directamente en español |
| Ventanas de instancia única | Infraestructura, no cobertura funcional | Existe el servicio de pila, pero sólo lo consumen sus pruebas; no se encontró un anfitrión que renderice esa pila. Los diálogos actuales de captura, compartir, clip y renombrar son flujos independientes |
| Comunicación | Parcial | Emparejamiento, eventos y envío de archivos por partes tienen pruebas; no equivale a las salas, usuarios y Live compartido de Metrica |
| Disposición de paneles | Confirmada | Paneles móviles, plegables y redimensionables; nueve espacios de trabajo con Ctrl+Alt+1…9 y cierre reversible del módulo enfocado con Ctrl+W |
| Explorador | Hecho y probado en la app | Ver «Explorador» al final |
| Inicio y recientes | Confirmado | La bienvenida propia de Tobby carga los recientes al arrancar y al cerrar el proyecto activo; permite crear, elegir, reabrir o quitar un reciente sin entrar al Explorador |
| Sesión, licencia y actualización | Ausentes o sólo modelados | Los enums o servicios base no constituyen pantallas funcionales |
| Tracking, calibración y Surface | Aplazados | Se mantienen fuera de este cierre por decisión del proyecto |

Verificación automática actual:

- `ng test`: **68 archivos, 816 pruebas aprobadas**.
- `cargo test -p app`: **72 aprobadas y 6 ignoradas** por hardware/red; 0 fallos. Cámara, URL y RTMP se ejecutaron además de forma explícita con `--ignored` y pasaron.
- `ng build`: compila. Avisos vigentes: paquete inicial de **649,26 kB** sobre presupuesto de 500 kB; estilos de timeline de **7,99 kB**, búsqueda del Explorador de **6,96 kB** y Explorador de **4,45 kB** sobre presupuesto de 4 kB.
- `cargo build --release -p app`: compila.
- No se hizo en esta pasada una comparación visual lado a lado. Sí se probaron fuentes reales de Live; el micrófono quedó bloqueado por el permiso de privacidad de Windows indicado abajo.

## Resumen

| Área | Estado | Nota |
|---|---|---|
| Línea de tiempo de codificación | Cubierta | Menú prácticamente idéntico al de Metrica |
| Línea de tiempo de dibujos | Cubierta | Sin lo que depende de tracking |
| Organizador | Cubierto | Importar contenedor y pestañas de proyecto hechos |
| Reproductor | Cubierto en transporte, con segunda pantalla | — (la «reproducción encadenada» no existe en Metrica) |
| Visualizaciones | Catálogo igualado (70) | 13 dependen de cancha calibrada o tracking; ver su documento |
| Exportar | Cubierto | Vídeo, contenedor, XML, CSV, cola y nombre por partes |
| Live (captura) | Cubierto y verificado con fuentes reales | Sin vídeo es accesible desde un proyecto vacío; cámara con micrófono, URL y RTMP pasaron pruebas reales. También se comprobó el flujo completo en la ventana y se corrigió la continuidad del contador al abrir automáticamente la secuencia |
| Panel de codificación | Cubierto | Plantillas propias, vínculos, activación, imágenes, zoom/fondo persistentes y fuente automática |
| Atajos de teclado | Parcial | Hay cobertura amplia, pero falta una prueba que calcule cuántas de las 130 acciones están realmente registradas |
| Idioma | Parcial | Los textos están escritos en español; no se puede cambiar de idioma |
| Compartir / comunicación | Parcial | Servidor básico; mucho menos que Metrica |
| Disposición de paneles | Cubierta | Nueve disposiciones propias y sus atajos |
| Explorador de proyectos | Hecho | Ver «Explorador» al final |
| Inicio y recientes | Cubierto | Bienvenida propia con crear, abrir, reapertura directa, ubicación, último uso y limpieza del historial |
| Sesión, licencia, actualización | Falta | Varias excluidas a propósito |
| Tracking y Surface | Aplazado | Decisión previa |

### Verificación de Live del 17 de noviembre de 2026

- Frontend y servicios: **63/63** pruebas de Captura, dispositivos, URL, servidor RTMP y captura sin vídeo.
- Rust: **14/14** pruebas unitarias del grabador.
- Cámara real: abrió en **0,76 s**, produjo vista previa y dos MP4 válidos (6,033 s y 1,967 s), incluida pausa y reanudación.
- URL real: sondeó y capturó un flujo de 640×360 a 25 fps con vídeo y audio; MP4 de 4,101 s.
- RTMP real: abrió el servidor, recibió un publicador en 1,71 s y produjo un MP4 de 1280×720 con vídeo y audio de 4,088 s.
- Ventana real: se eligieron `USB2.0 HD UVC WebCam` y `Micrófono (Realtek(R) Audio)`, se obtuvo vista previa, se creó y abrió automáticamente la secuencia, se grabó y se terminó desde el panel Cámara. El MP4 final duró **59,588 s** y contiene H.264 1280×720 más AAC estéreo a 48 kHz.
- Durante esa prueba se detectó y corrigió que el contador propio del panel volvía a cero al reconstruirse dentro de la disposición principal; ahora retoma el tiempo del servicio y tiene una prueba de regresión.
- Accesibilidad: se corrigió el bloqueo por el que Captura no aparecía en proyectos sin secuencia y se añadió una prueba de interfaz que lo cubre.

## Cubierto

Evidencia: etiquetas en la interfaz de Tobby.

**Organizador.** Crear, abrir y cerrar proyecto; reparar y restaurar; nueva carpeta, secuencia de codificación, diapositiva y tablero táctico; importar vídeo como clip e importar imagen; enlazar y convertir vídeo; duplicar (también en carpeta nueva); copiar, cortar y pegar; renombrar; colores; columnas (duración, FPS, resolución, ruta, notas, etiquetas, última modificación); mostrar en carpeta; exportar como vídeo; reproducir en pantalla completa; ver ocultos; aviso de vídeo faltante.

**Línea de tiempo de codificación.** Código nuevo (arriba/abajo), añadir evento en la aguja, mover antes/después, ordenar códigos (alfabético, color, número de eventos, original), reasignar orden, ocultar códigos vacíos, seleccionar a izquierda/derecha, sincronizar con la aguja, fusionar (ordenado estricto y flexible, sin orden estricto y flexible, superpuestos) con condiciones de parada (brecha máxima de 5 s a 5 min, interrumpir en evento ajeno), crear a partir de códigos o eventos elegidos, plantillas (guardar y cargar), importar XML, exportar XML/CSV/vídeo/contenedor, guardar como clips.

**Línea de tiempo de dibujos.** Agrupar (estándar y con padre), desagrupar, orden (encima, debajo, al principio, al final), pausas, ajustar y alinear inicio/fin, guardar y actualizar preset, ir a ajustes de croma.

**Reproductor.** Reproducir/pausar, cuadro a cuadro, saltos de 1, 5 y 15 s, velocidades, cuarto de velocidad en ambos sentidos, silencio, elemento anterior/siguiente, pantalla completa, presentación; grabar y guardar clip (también en la carpeta seleccionada) con sus ajustes; descripción del clip; unidades de distancia y velocidad; aceleración por hardware y renderizado directo en GPU.

**Exportar.** Vídeo, contenedor, XML y CSV; selección y orden de secuencias o eventos; cola con progreso, cancelación y vuelta al origen; nombre de archivo por partes; resolución y FPS predefinidos o personalizados; cinco niveles de calidad o bitrate manual; H.264/H.265; audio AAC con frecuencia elegible; aceleración de codificación por hardware con caída segura a CPU; YUV420P/NV12; exportación en un archivo o por separado. Antes de empezar comprueba los videos de origen y que los destinos no existan; el backend tampoco sobrescribe archivos.

**Visualizaciones.** Las mismas 70 del catálogo de Metrica, en las mismas 9 categorías. El detalle (incluidas las diferencias de animación y de perspectiva) está en [visualizaciones-comparacion-2026-11-12.md](visualizaciones-comparacion-2026-11-12.md).

**Live.** Fuente abierta con vista previa, dispositivo / URL / servidor RTMP, pausa sin huecos, línea de tiempo por cuadros, retroceder y volver al vivo, inactividad de 45 s, codificación automática o manual, H.264/H.265 con aceleración opcional, perfiles reutilizables, reconexión segura, formato esperado del servidor configurable, clips durante la captura, recuperación tras un cierre y vista previa compartida a celulares emparejados. Detalle y pruebas en [linea-de-tiempo-plan-sin-tracking-2026-11-16.md](linea-de-tiempo-plan-sin-tracking-2026-11-16.md).

## Parcial

| Qué | Lo que hay | Lo que falta |
|---|---|---|
| **Atajos de teclado** | El modelo conserva 130 acciones y hay manejadores para reproductor, tabla, organizador, clips y algunas acciones de timeline | Falta una prueba que enumere el registro efectivo y evite que el recuento se desactualice. Varias funciones siguen disponibles sólo por menú o botón |
| **Panel de codificación** | Botones con forma, imagen, texto, vínculos (guardar, ocultar y quitar), etiquetas incluidas/excluidas, plantillas propias, activación, zoom/fondo persistentes y fuente automática | — |
| **Idioma** | `LanguageService` y `es.json`/`en.json`, usados por varios componentes base | Cobertura pequeña frente a la interfaz completa; muchos textos están escritos directamente en español y no hay selector de idioma |
| **Ventanas (`single-instance-popup`)** | Servicio de pila y modelos; los flujos visibles actuales usan diálogos o paneles propios | Falta un anfitrión que renderice la pila y las ventanas reales. Un enum o un caso del servicio no cuenta como ventana implementada |
| **Compartir / comunicación** | Servidor local, emparejamiento, eventos, envío reanudable de clips y vista previa Live JPEG activada explícitamente | Faltan cuentas/salas remotas y transmisión fuera de la red local; comparar líneas dejó de ser una medida fiable |
| **Disposición de paneles** | Paneles móviles y plegables, nueve disposiciones con atajo y cierre reversible del seleccionado | — |
| **Pistas de ayuda** | Servicio y modelos; además hay textos de ayuda locales en algunos paneles | No se encontró un anfitrión de las pistas guiadas; Metrica tiene 24 |
| **Menú de ajustes** | Aceleración por hardware y GPU directa por reproductor y globales, con estado visible | La preferencia de GPU dedicada sigue siendo integración del instalador/sistema operativo, no una función del reproductor |

## Falta

Esta tabla sustituye la lista original de faltas. Las funciones que se implementaron durante el 16 de noviembre ya no aparecen como pendientes.

| Qué | En Metrica | Prioridad sugerida |
|---|---|---|
| **Sesión de usuario, licencia, módulos** | `user`, `module-manager`, ventana de mejora de plan | Decisión pendiente: sin sesión, algunos almacenamientos por usuario no guardan |
| **Actualización de la app** | Ventana y servicio | Depende de la distribución |
| **Recorrido guiado, ayuda en línea, migración de Play3** | — | Excluidos a propósito |

## Aplazado a propósito

Tracking automático y manual, calibración de cancha, homografía y Surface. Las pruebas actuales del catálogo identifican 4 visualizaciones que necesitan tracking y otras 9 que necesitan una cancha calibrada: 13 en total. No se volvió a encontrar evidencia reproducible para el recuento histórico de «36 archivos de reserva», así que ya no se usa como medida de avance.

## Comparación directa de renderizado y presentación (19 de noviembre)

- **Chroma key:** se compararon umbral, suavizado, desenfoque, contornos y las tres vistas. Se corrigió la vista `color`, que antes era idéntica a la normal. El cálculo de hasta 32 colores ahora se hace en una máscara GPU a la resolución configurada por el medio (0,33 por defecto) y el contorno usa un suavizado 3×3 al recomponer. En 4K al tercio, el bucle costoso trabaja sobre 1280×720 en vez de 3840×2160; en la resolución final sólo se muestrea la máscara. Las pruebas verifican el límite de colores, opacidad, orientación, limpieza al cambiar de medio, modos, tamaño 1080p/4K y que la máscara sólo se calcula cuando hay vídeo y colores. Sigue pendiente juzgar visualmente césped e iluminación reales porque esa apreciación no se puede demostrar con el vídeo/GPU simulado.
- **Transiciones:** se compararon la ventana temporal de entrada/salida/bucle, curvas, retraso, dirección, prioridad salida > entrada > bucle, combinación por propiedad, sprites y herencia dentro de grupos. El mismo motor determinista recibe el tiempo del reproductor tanto en lienzo, Showcase como durante la exportación cuadro a cuadro. Las pruebas nuevas cubren combinación simultánea, retraso y composición de opacidad/escala de padre e hijo; las pruebas existentes cubren todas las curvas, búsqueda hacia atrás y salida exportable.
- **Variables de texto:** Tobby reconoce las mismas nueve clases (`name`, `speed`, `distance`, `distance-covered`, `timer/countdown`, `dimension`, `title`, `notes`, `tags`) y sus unidades, pistas y decimales. Se corrigió el preset de distancia para insertar cero decimales, como la referencia. Los datos de secuencia proceden del contexto común del reproductor, que también usan Showcase y exportación; lo dependiente de tracking conserva valores neutros hasta esa fase.
- **3D sin tracking:** se comprobó cámara de perspectiva, profundidad, escalado, orden con chroma y antialiasing WebGL2. Se encontró y corrigió que `Shape3d` creaba geometría volumétrica pero no quedaba marcado como 3D obligatorio, por lo que podía entrar en una escena 2D. Ahora cubo, esfera y cilindro usan siempre cámara/escena 3D y prueba de profundidad. La exportación usa el mismo motor, cámara y materiales a la resolución final.
- **Presentación (`showcase`):** lista del Organizador, anterior/siguiente, avance y reproducción automáticos, temporales aislados por clip, limpieza/deshacer, transiciones, pantalla completa, ventana Showcase y sincronización de segunda pantalla están cubiertos por pruebas. La sesión automatizada de 300 clips confirma que no arrastra temporales ni estado. Falta únicamente la observación manual de sala con dos monitores y vídeo real (cambio repetido ventana/pantalla completa y juicio visual); el controlador visual de Windows no estuvo disponible durante esta pasada, así que no se afirma una prueba que no se ejecutó.

Verificación de esta pasada: 865/865 pruebas TypeScript, build de producción correcto y exportación nativa con vídeo real (`exporta_videos_reales`) correcta. Vitest mostró un aviso al tardar en terminar un `vmThreads` después de que las 865 pruebas ya habían pasado; no hubo prueba fallida. El build conserva los avisos de presupuesto de bundle/CSS ya documentados.

## Sin revisar en esta pasada

- La línea de tiempo conserva una barra liviana con el nombre del medio. Se retiraron el servicio sin consumidor y el comando nativo de forma de onda; las miniaturas que usa la exportación permanecen porque sí tienen un consumidor activo.
- El lado nativo: Metrica usa su librería `metrica-media`; Tobby usa FFmpeg. No son comparables archivo por archivo.

## Qué conviene hacer primero

1. **Completar la prueba manual de Live** con cámara, micrófono, URL y RTMP; las seis pruebas Rust de hardware/red siguen ignoradas por defecto.
2. **Panel de codificación y atajos**: ver/ocultar vínculos, plantillas propias, activar/desactivar el panel y conectar las acciones que sólo tienen botón o menú.
3. **Anfitrión real de ventanas de instancia única**, selector de idioma y disposiciones 1–9.
4. Decidir el alcance de **explorador**, pestañas de proyecto, actualización e inicio de sesión.

## Correcciones y avances (16 de noviembre, más tarde)

Al implementar varias de las faltas aparecieron errores de esta revisión. Se corrigen aquí.

**Errores del informe**

- **Diapositiva, tablero táctico e importar imagen no están cubiertos.** Aparecen en el menú «Nuevo elemento», pero deshabilitados con la marca «próximamente». Los servicios que los crean existen; no se activaron porque no se comprobó que el reproductor los dibuje.
- **La «reproducción encadenada de clips» no existe en Metrica.** `ReplayClip`, `NextClipIfFinished` y `ContinueVideoAfterClip` están en su tabla de atajos, pero nada los usa (de las 24 acciones del reproductor se consumen 21). No hay nada que igualar.
- **Las carpetas de presets ya existían en Tobby** como grupos (crear, renombrar, quitar y mover presets entre grupos), además de favoritos. Lo que faltaba era importar y exportar.
- **Lección de método:** una etiqueta en el menú no prueba que la función esté activa; hay que mirar si está deshabilitada.

**Hecho**

| Qué | Cómo quedó | Límite |
|---|---|---|
| Anterior / siguiente elemento | Fuera de una codificación con eventos, pasa a la secuencia vecina del organizador, como en Metrica. Las funciones existían, pero nadie las llamaba | — |
| Importar contenedor | `.tobbycontainer` → carpeta nueva con sus carpetas, secuencias, dibujos y codificación, todo con ids nuevos y relaciones remapeadas; los vídeos, imágenes y archivos auxiliares se copian al proyecto sin reemplazar uno existente. En el menú de fondo del organizador y con su atajo | Tracking y calibración siguen aplazados; sin migraciones de versiones antiguas |
| Grabar sin fuente de vídeo | Fuente «Sin vídeo (solo codificar)»: crea una secuencia de codificación que crece con el reloj, con pausa, y se conserva al terminar. Se recupera si la app se cierra a mitad. Igual que en Metrica, sin una fuente audiovisual se conservan la secuencia y sus eventos de codificación; no se crean clips de vídeo porque no existe un archivo del que recortarlos | — |
| Importar y exportar presets | Todos los presets o un grupo, a `.tbbpreset`; al importar reciben ids nuevos, conservan su grupo y recuperan las imágenes incrustadas | El archivo es propio de Tobby y no se confunde con `.pl3preset` de Metrica |

Pruebas: `cargo test -p app` 71 pasan (6 ignoradas por requerir hardware); `ng test` 756 de 756; `ng build` compila. Nada de esto se probó en la ventana de la app.

**Hecho después (segunda pantalla y fondos de secuencia)**

| Qué | Cómo quedó | Límite |
|---|---|---|
| Segunda pantalla | Botón «Segunda pantalla» del reproductor y «Reproducir en Segunda Pantalla» del organizador. Abre otra ventana de Tauri (960×600, se lleva al otro monitor y se maximiza) con el lienzo y los controles de reproducción. La ventana principal le manda la secuencia y sus dibujos en cada cambio. El reproductor es el mismo en las dos ventanas: lo que se hace en una pasa en la otra. En la segunda se editan los dibujos como en el lienzo principal (mover, ajustar, borrar, copiar, duplicar); lo guarda la principal, y Ctrl+Z / Ctrl+Mayús+Z deshacen allí. Si ya está abierta, la trae al frente; se cierra con la principal | No se eligen herramientas de dibujo nuevas en la segunda (se dibuja en la principal). El vídeo va sin sonido (el sonido sale de la principal) |
| Diapositiva, tablero táctico, importar imagen | Activos en «Nuevo elemento». Cada secuencia nueva lleva su fondo como dibujo, igual que en Metrica: diapositiva (color #242939), imagen (fondo blanco y la imagen a su tamaño) y tablero con cancha en 3D. Al duplicar, copiar o borrar la secuencia, los dibujos van con ella | — |
| Configuración del fondo | Diapositiva: color. Tablero: fondo, campo, líneas, margen y cámara 3D, más transiciones | Faltan: en el tablero, la pestaña «Tracking de Campo» (deporte, unidad, largo, ancho, celdas), así que siempre es de fútbol; en la diapositiva con imagen, las pestañas de seguimiento de campo y croma, que en Tobby tampoco tiene el vídeo |
| Pie del reproductor (como Metrica) | Elemento anterior y siguiente, porcentaje de zoom respecto del tamaño real del vídeo hasta 1000 % y factor de resolución (Full a 1/16), en la ventana principal y en la segunda. Elemento anterior/siguiente desde la segunda navega en la principal | — |

Correcciones encontradas al probar en la app: los fondos de diapositiva y tablero tapaban los dibujos (se creaban sin marcarse como guardados; los ya creados se corrigen al dibujarse); «elemento anterior/siguiente» abría la secuencia vecina en un reproductor que no se ve, así que no hacía nada; el letrero «Secuencia sin vídeo» tapaba diapositivas y tableros; el título del clip salía corrido en lienzos quietos; un salto recibido de otra ventana no actualizaba el reloj (afectaba también a la presentación).

Pruebas actuales: `ng test` 782 de 782 y `ng build` compila; la última verificación Rust sigue siendo `cargo build --release -p app`. Probado anteriormente en la ventana de la app: crear y dibujar los tres fondos, dibujar encima, editar el tablero, abrir la segunda pantalla, sincronizar en los dos sentidos, mover, borrar y deshacer desde la segunda, zoom, resolución y elemento siguiente desde las dos ventanas. Los cambios posteriores del panel de codificación, las disposiciones 1–9 y el menú contextual del reproductor todavía requieren la pasada visual manual.

**Hecho después (pestañas, búsqueda y notificaciones) · 17 de noviembre**

| Qué | Cómo quedó | Límite |
|---|---|---|
| Pestañas de proyectos | Como los organizadores de Metrica: «Abrir» y «Nuevo» reemplazan el proyecto de la pestaña activa; «… en nueva pestaña» (menú ≡ del organizador, botones ＋ y «Abrir…» de la barra, Ctrl+Alt+N / Ctrl+Alt+O) agrega una; abrir un proyecto que ya está en otra pestaña va a esa; «Cerrar proyecto» deja la pestaña vacía; «Cerrar pestaña» sólo aparece con más de una. Cada pestaña recuerda su secuencia | Una sola área de organizador: las pestañas cambian el proyecto que muestra, no abren organizadores en paralelo |
| Búsqueda en codificación | Bloque «Filtros» al activar el filtro: «Filtro por ID» con fichas de códigos, etiquetas e importaciones (× quita, + agrega) y «Filtro por Texto» con los botones Código, Etiqueta y Notas y la caja de texto; debajo, cuántos eventos pasan y cuánto duran. Mismo criterio que Metrica (`filterCodingEvents`): las etiquetas elegidas tienen que estar todas; el texto, en alguno de los campos elegidos (las etiquetas incluyen su grupo). La búsqueda de la tabla de eventos ahora entiende frases tras un campo (`code:"Gol local"`) | El filtro vive mientras la app está abierta (no se guarda en el proyecto) |
| Notificaciones | Catálogo de Metrica en español e inglés y avisos conectados: captura terminada, por inactividad, cámara o micrófono denegados, archivo en uso o ya usado por el proyecto, error de conexión o de inicio; carpeta de exportación no disponible; errores de importar/exportar XML, CSV y plantillas; compartir con el celular; celular conectado/desconectado; «hace falta un proyecto»; «el archivo ya no existe» al mostrar en carpeta; disco lleno y error de lectura/escritura reconocidos en los mensajes de Windows y Unix | Sin los de funciones que Tobby no tiene (actualización, ATD, usuarios con nombre) |

Imágenes en presets: ya estaba hecho por otra sesión (el `.tbbpreset` incrusta cada imagen externa una vez y al importar la extrae); se verificaron sus pruebas TypeScript y Rust.

Pruebas: `ng test` 801 de 801; `ng build` y `cargo build --release` compilan. Probado en la ventana de la app: las seis situaciones de pestañas, el bloque «Filtros» y el aviso «El archivo ya no existe».

**Explorador (Nexus Explorer de Metrica) · 17 de noviembre**

Se abre con el botón «Explorador» de la cabecera, el menú «Explorador › Abrir Explorador» o Ctrl+Alt+E; ocupa toda la ventana sobre la app. Lleva el nombre y los colores de Tobby, no los de Metrica.

| Qué | Cómo quedó | Límite |
|---|---|---|
| Seleccionar proyectos | Proyectos cargados aparte del organizador (el abierto entra solo), con sus secuencias de codificación (y las que tienen eventos) para elegir cuáles entran; duración total; recientes; elegir o soltar proyectos | Importa pares vídeo + XML (por nombre o buscando al lado el que falta), lotes de XML y contenedores PL3 al proyecto propio «Explorador» (en la carpeta de datos de la app), con resumen al terminar y «Eliminar Seleccionados» |
| Barra con fichas | TODOS / UNO / NINGUNO, Y / O, DESDE / HASTA (minuto editable), paréntesis con color por nivel, quitar con ×, Retroceso, Ctrl+Z / Ctrl+Y propios, sugerencias al escribir (operador + término en un paso), ayuda «Cómo Buscar». Mismas reglas que Metrica (copiadas de su código) | Las fichas de término se arrastran a otro conjunto y los paréntesis a otra posición (sólo se ilumina donde es válido). Se corrigió un fallo de Metrica: con tres conjuntos, «( )» dejaba el grupo fuera de la búsqueda |
| Resultados | Filtro por secuencia, filtro rápido (también por tiempos como «1m 5s»), resumen, tabla ordenable (orden natural), selección que se conserva entre consultas, página y filas por página (se recuerda) | Clic en una fila abre la vista previa a la derecha: vídeo del evento (con pantalla completa), anterior / siguiente, y datos (código, secuencia, proyecto, marca de tiempo, duración, etiquetas, notas). Sin ajuste de tamaño de columnas |
| Acciones | Crear lista de reproducción en el proyecto del organizador (y su menú: en una carpeta, guardar clips en una carpeta, en la última o en la abierta), Exportar Vídeo (va al panel Exportar) y Exportar Contenedor (eventos de varias secuencias y proyectos en un `.tobbycontainer`) | — |
| Sesiones | Nueva (en blanco o copiando la actual), restaurar, guardar, renombrar, eliminar con deshacer; la que se abre sola no queda si no se guarda; aviso de cambios sin guardar y de cierre (con «no volver a mostrar») | — |

Pruebas: 814 de 814. Probado en la app con dos proyectos: cargar, sugerencias, «Ataque Y Primer tiempo» (4 eventos de dos proyectos), seleccionar y crear la lista «Ataques 1T» con 4 clips en el organizador, minimizar y volver. Segunda ronda en la app: vista previa (clic en fila, anterior / siguiente, cerrar), arrastrar «Primer tiempo» al primer conjunto (sólo se iluminan los huecos válidos), exportar un contenedor con 4 eventos, importar un par vídeo + XML («partido», 2 eventos de Contragolpe que se buscan y se ven en la vista previa) y ese contenedor (4 secuencias), y «Eliminar Seleccionados» (quedó sólo «partido»). El resumen de un contenedor ahora cuenta sus secuencias y no repite el aviso del organizador.



**Formato de contenedor propio · 17 de noviembre.** Tobby es una app nueva: los contenedores se exportan e importan como `.tobbycontainer` (antes usaba la extensión de Metrica). Se quitó la importación de listas de Play 2 (`.pl3playlist`), que no corresponde a Tobby. El contenido interno (TAR con `container.json`) no cambia.

**Contenedores portátiles completos · 18 de noviembre.** Antes de exportar se abre una ventana propia de Tobby para revisar, renombrar, quitar, reordenar y jerarquizar carpetas y secuencias. Cada vídeo se valida visualmente como listo, pendiente de conversión o ausente. Se pueden exportar carpetas completas con su árbol, vídeos, diapositivas, pizarras y sesiones sólo de codificación. El paquete incluye todos los dibujos, códigos, etiquetas, grupos, importaciones, elementos estáticos, enlaces y eventos; también incrusta las imágenes, XML y demás archivos externos que se referencian. La cola y su historial son específicos de contenedores, conservan el estado por elemento y sobreviven al reinicio. Si el destino existe, Tobby propone automáticamente `Nombre (2).tobbycontainer`, sin sobrescribirlo. Tracking y calibración permanecen fuera por decisión del proyecto.

Verificación de este bloque: `ng test` 860 de 860; `ng build` compila (quedan sólo los avisos de presupuesto ya documentados); `cargo test -p app --lib` 73 pasan y 6 pruebas de hardware quedan ignoradas.

**Live lado a lado con Metrica · 17 de noviembre.** Misma webcam (1280×720 a 10 fps) y mismos pasos en las dos apps. Igual: pausa sin hueco, volver atrás e «Ir al vivo», eventos de 10 s que terminan en la aguja (en vivo y mirando atrás), archivo H.264 + AAC. Se corrigió en Tobby para igualar a Metrica: confirmar antes de detener («Detener grabación»), al grabar y al terminar se abre la secuencia de codificación con el modo grabar (●) encendido, volver atrás sigue reproduciendo lo grabado, «EN VIVO» en gris durante la pausa, la grabación se propone en la carpeta `capturas` del proyecto, el bitrate automático se ve desde que se elige el formato, la primera vez ya vienen elegidas la cámara y el micrófono, «Configuración de Elementos» muestra «Ajustes de Código» y «Guardado de Código» (título, colores, atajo, tipo, tiempo antes/después) al elegir un código, el menú «+» incluye «Importar XML…» y crear un código confirma con «Crear». Si FFmpeg se detiene, el aviso incluye su motivo. Una grabación de 6:02 terminó sin cortes. También como Metrica: sin secuencia abierta, abrir la fuente crea la secuencia de captura («01», «02»…) y muestra toda la vista de Live con la cámara; grabar reutiliza esa secuencia y le pone el nombre del archivo. Cerrar la fuente sin grabar la deja en el organizador, como Metrica.

**Ampliación de Live · 18 de noviembre.** Los ajustes ahora permiten guardar configuraciones completas con nombre; el servidor de entrada usa ancho, alto y FPS configurables; una fuente que falló se puede reconectar sin anexar datos a un MP4 cortado; la salida admite H.264 o H.265 y permite forzar CPU o intentar NVENC/Quick Sync/AMF con caída segura al codificador por CPU. La sala local puede compartir la vista previa si el usuario activa la casilla: anuncia un protocolo propio de Tobby y envía los JPEG ya producidos por el grabador, con cabecera binaria `TBBLIVE\0` para no confundirlos con las partes de clips. Pruebas finales: 853 Angular y 72 Rust aprobadas; las 6 pruebas físicas continúan ignoradas por defecto. Tobby mantiene una sola captura activa por proceso para evitar duplicar cámaras/codificadores en equipos de 4 GB; captura simultánea multicámara no se declara cubierta.

**Showcase lado a lado con Metrica · 18 de noviembre.** Comparado en las dos apps. Corregido en Tobby: lo dibujado en la presentación va a una capa temporal propia (como las «live annotations» de Metrica) y ya no entra al proyecto ni a su Deshacer; panel compacto con barra de tiempo, velocidad 0,25×–2×, pantalla completa, botones grandes (anterior, reproducir/pausar/repetir, siguiente, deshacer, papelera) y presets con miniatura; lista de clips con miniaturas y carpetas, plegable; sin barras de dibujo; gestos táctiles (toque, doble toque ±10 s, mantener 4×/atrás, pellizco, tres dedos); «Visualizar Controles» Izquierda/Derecha/Ambos/Ninguno con los paneles repetidos en «Ambos»; auto-avance con las esperas de 1 s de Metrica; abrir un clip desde la lista ahora lo abre en el reproductor de la presentación. Diferencia que queda: Metrica abre el Showcase en una ventana aparte; Tobby lo muestra sobre la ventana principal.

**Exportación de vídeo ampliada · 18 de noviembre.** El panel ya expone los ajustes que antes sólo existían en el modelo: resolución personalizada hasta 8K, FPS fraccional o personalizado, bitrate manual, frecuencia de audio, codificación por hardware y formato de píxel. Permite ordenar el lote sin modificar el proyecto y componer los nombres de salida por partes. La lectura asíncrona de cuadros de la GPU se puede activar o desactivar; no se presenta como «cero copia», porque el lienzo todavía entrega RGBA a FFmpeg por el canal local. El preflight sondea cada entrada y bloquea destinos existentes; Rust usa además `-n`, de modo que una carrera entre la comprobación y el inicio tampoco reemplaza un archivo. Verificación: 13 pruebas focalizadas Angular, 8 pruebas focalizadas Rust —incluida una exportación MP4 real—, 73 pruebas Rust completas y compilación de producción. La prueba GSAP que falló por tiempo durante la primera corrida completa pasó aislada inmediatamente después; no pertenece a exportación.

**Inicio y proyectos recientes · 18 de noviembre.** Tobby ya tiene una bienvenida funcional propia, no una copia visual de Metrica. Se presenta cuando arranca sin proyecto y cuando la pestaña activa queda vacía. Las preferencias se cargan al iniciar para mostrar los proyectos recientes sin abrir primero el Explorador; cada entrada enseña nombre, ubicación y último uso, abre el proyecto directamente o se puede quitar del historial. Crear y abrir usan los mismos flujos seguros del Organizador. La vista se adapta a ventanas estrechas y todos sus botones tienen nombre accesible.
