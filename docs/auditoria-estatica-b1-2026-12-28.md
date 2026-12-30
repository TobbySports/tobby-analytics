# Auditoría B1 de Tobby Analytics

Revisión estática del árbol local realizada el 28 de diciembre de 2026. Incluye código de frontend, escritorio Rust, persistencia, exportación, renderizado, integración continua y documentación de análisis. No se ejecutaron compilaciones, pruebas, modelos, exportaciones ni instalaciones. No se modificó código funcional ni proyectos del usuario.

Esta es una auditoría transversal con revisión focalizada de rutas críticas. No certifica cada función del repositorio ni paridad con Metrica. Los resultados de ejecución mencionados proceden de mediciones anteriores y están identificados como tales.

## Resultado principal

La prioridad es proteger el guardado y asegurar que la exportación respete los ajustes del usuario. Después conviene cerrar la validación independiente de calibración y tracking, controlar la memoria y preparar una distribución reproducible. Hay funcionalidades implementadas que anteriores conversaciones describieron erróneamente como pendientes.

## Hallazgos comprobables

### B1-01 · Alta · Propagación de errores de guardado

En `frontend/src/app/core/services/database/base-database.ts`, `updateMany` y `removeMany` actualizan memoria antes de persistir. `_enqueue` captura el error de escritura, llama a `_onError` y registra en consola, pero no vuelve a rechazar la promesa. `flush()` devuelve esa promesa resuelta. Así, un fallo de disco puede dejar memoria y almacenamiento distintos y una espera de guardado que no informa el fallo a su llamador. La notificación de error existe y no debe confundirse con recuperación del contenido.

La ruta por lotes de `workspace-databases.ts` conserva `_pendingChanges` y permite reintento. Es un mecanismo diferente que no elimina el problema de la ruta individual.

Mejora propuesta: conservar explícitamente las escrituras fallidas, mantener estado de cambios sin guardar y hacer que el cierre y `flush()` comuniquen el fallo. La cola debe poder continuar y reintentar sin quedar bloqueada permanentemente por una promesa rechazada.

Criterio de cierre: provocar un fallo de escritura controlado, comprobar que el cierre no anuncia éxito, reintentar, reabrir el proyecto y recuperar exactamente los cambios.

### B1-02 · Alta · Ajustes de animación incompletos en AMD

`frontend/src/app/core/services/export/native-clip.ts` valida nombres y activación de transiciones, pero calcula escala con `elapsed/400` y fundido con `elapsed/500`. No valida todos los parámetros de duración, retraso o curva de esas transiciones. La interfaz permite editar transiciones mediante `rendering/element-settings/transition-settings.ts`.

Un dibujo puede conservar los mismos nombres de transiciones, cambiar sus ajustes y seguir entrando en el perfil AMD con tiempos fijos. Es una incompatibilidad detectable por lectura de código, pendiente de reproducción específica.

Mejora propuesta: rechazar cualquier configuración que el compositor no reproduzca exactamente, o compartir la evaluación temporal con el renderizador habitual. Añadir casos con duración y retraso distintos al preset.

### B1-03 · Alta · Fidelidad y alcance del compositor nativo

`tools/rendimiento/nativo/amf.cpp` implementa fórmulas propias de cobertura, brillo, máscara de césped y grosor. `native-clip.ts` requiere cuatro elementos concretos y tres identificadores de jugador. `native_export.rs` restringe la fuente a VP9, 1280×720, 50 fps, BT.709 limitado, y la salida a H.264 de calidad alta con YUV420P y hasta 6.000 cuadros.

El motor general continúa siendo necesario para otras resoluciones, códecs, GPU y visualizaciones. La aceleración observada de Recording 9 no representa todo el catálogo. La revisión visual anterior mostró una diferencia de grosor en el enlace.

Mejora propuesta: mantener la opción experimental, documentar compatibilidad y ampliar por familias de efectos con comparación localizada de figuras. No basta SSIM global para aceptar brillo, bordes y oclusiones.

### B1-04 · Media · Diagnóstico del fallback

`export-video.service.ts` captura el fallo nativo, lo envía a `console.warn` y continúa con el exportador habitual. `native_export.rs` descarta stderr de los procesos y devuelve mensajes generales de salida, cancelación o tiempo agotado.

Esto dificulta explicar por qué una exportación pasó de unos diez segundos a un tiempo superior.

Mejora propuesta: guardar motor solicitado, motor usado, motivo del cambio y un tramo acotado del registro del proceso en el historial. Separar cancelación, incompatibilidad, ausencia del ejecutable y fallo del controlador.

### B1-05 · Alta para distribución · Compositor fuera del paquete normal

`native_export.rs` busca `tobby-compositor.exe` junto a la aplicación. `desktop/src-tauri/tauri.conf.json` empaqueta FFmpeg, FFprobe, bibliotecas y modelos, pero no ese compositor. `tools/rendimiento/nativo/compilar.cmd` genera `compositor.exe`. La prueba anterior necesitó instalarlo manualmente con el nombre esperado.

Mejora propuesta: una construcción opcional reproducible que genere e instale el nombre correcto, identifique su versión y conserve fallback cuando no esté disponible. Comprobar después en una instalación limpia.

### B1-06 · Media · Caché de superficies

`surface-player.ts` guarda promesas por ruta y fecha en un Map. Un fallo queda almacenado como `null` para esa clave. Cambiar fecha crea otra entrada. Existe `clear()`, pero la búsqueda en `playback-canvas.controller.ts`, propietario de la biblioteca, no encontró una llamada a ese método.

Riesgo de retención de superficies antiguas durante una sesión y de que un error transitorio no se reintente con la misma clave. No se midió una fuga ni su tamaño.

Mejora propuesta: invalidar fallos, limitar entradas y liberar al cambiar de proyecto o destruir el controlador. Probar múltiples revisiones de una superficie y un archivo temporalmente inaccesible.

### B1-07 · Media · Memoria al abrir proyectos

`BaseDatabase.open()` carga todos los documentos de cada tipo. Las actualizaciones clonan datos, documentos existentes y el lote a escribir. Es una elección válida para lecturas síncronas, pero requiere medir memoria en proyectos grandes antes de prometer funcionamiento con 4 GB.

Mejora propuesta: medir por número de documentos y pestañas, reducir clones redundantes donde se conserve aislamiento y estudiar carga diferida de información pesada. No introducir paginación sin revisar consumidores e índices.

### B1-08 · Alta para publicación · Estado local difícil de reproducir

El inventario registró 188 archivos modificados, 2 eliminados y 114 entradas sin seguimiento. Esto no significa que los cambios sean incorrectos, pero una compilación del commit actual no reproduce necesariamente esta app local.

Mejora propuesta: revisar y agrupar cambios por función, registrar código y pruebas necesarios y documentar qué binarios externos corresponden a cada versión. No añadir automáticamente resultados pesados, modelos o vídeos al repositorio.

### B1-09 · Media · CI no valida los recursos reales

`.github/workflows/ci.yml` construye Rust y Angular y ejecuta pruebas. Para recursos de Tauri crea archivos vacíos. Es útil para compilar, pero no demuestra que un instalador incluya modelos y DLL funcionales. Las pruebas ignoradas que requieren modelos o cámaras quedan fuera de esa ejecución.

Mejora propuesta: separar la comprobación de código de una validación de paquete real con inventario, tamaños y hashes de recursos, arranque e inferencia mínima. Ejecutarla en infraestructura de integración cuando corresponda, sin cargar continuamente el equipo de trabajo.

## Calibración y tracking

La evidencia reciente de `tools/field-calibration-qa/informe-planos-2026-12-26.md` registra huecos de proyección en Nacional–Rosario y Real Madrid–América, además de menor evidencia de pintura en M5. Estos son pendientes documentados de esa medición, no fallos reproducidos hoy.

La misma evaluación busca pintura cerca de la proyección, con ventana limitada, y advierte que fallos grandes pueden quedar sin medir. Debe completarse con puntos manuales independientes, error en metros y desfase temporal durante reproducción. Mantener las exclusiones de Chelsea y primeros planos indicadas por el usuario.

Para tracking, `docs/seguimiento-jugadores.md` contiene mediciones antiguas sin verdad anotada y mejoras de verificación de ida y vuelta. El código ha cambiado después. No corresponde declarar que conserva aquellas tasas de error ni que ya resolvió todos los cruces.

Pendiente de validación: un conjunto fijo con identidades anotadas que mida cambios de identidad, pérdidas, recuperación, cruces, jugadores del mismo equipo y cortes de cámara. Comparar también el resultado visible de rastro, trayectoria futura y enlaces, porque dependen de esos datos.

## Cobertura funcional y correcciones a la valoración anterior

| Área | Evidencia actual | Trabajo recomendado |
| --- | --- | --- |
| Superficie | `SurfaceRenderer` está registrado en `controllers/default-controllers.ts` y conectado a lectura de datos en el canvas | Revisar caché y salida visual, retirar la afirmación de que falta renderer |
| Recuperación | `crates/core-db/src/documents.rs` contiene reparación y restauración con backups | Comprobar fallos de guardado y recuperación completa, evitar presentarlo como inexistente |
| Comunicación | `communication.rs` implementa descubrimiento local, reconexión, intercambio de datos, HLS y JPEG | Verificar experiencia del cliente móvil y compatibilidad de versiones. La conexión entre redes distintas es un objetivo adicional |
| Codificación | Existen panel, propiedades, búsqueda, servicios y pruebas | Probar el flujo completo y atajos cuando se autorice una ronda funcional, sin inferir defectos solo por tamaño |
| Organizador | Panel y pruebas presentes | Revisar selección, nombres largos, jerarquía y rendimiento con muchos elementos |
| Línea de tiempo | Componentes especializados, pistas y pruebas presentes | Validar arrastre, recorte, solapamientos, deshacer y correspondencia temporal con el dibujo |
| Presentación | Controles, organizador y pruebas de distribución presentes | Confirmar segunda pantalla, cierre y retorno a edición con el mismo estado |
| Live | Backend de grabación y pruebas existentes | Revalidar cámara, audio, reconexión y detención prolongada en una sesión dedicada |
| Idiomas y accesibilidad | Se observaron textos españoles directamente en componentes y servicios | Inventariar textos localizables y revisar teclado, foco, contraste y tamaños táctiles |

Las filas de flujos funcionales son pendientes de comprobación, no errores confirmados. No se realizó una nueva comparación directa con Metrica. El informe local de comunicación del 26 de noviembre ya rectificaba la afirmación anterior sobre salas remotas de Metrica. No usar esa suposición como requisito de paridad.

## Orden propuesto

1. Corregir B1-01 y proteger escrituras fallidas.
2. Cerrar B1-02 y restringir AMD a configuraciones visualmente compatibles.
3. Mejorar diagnóstico e instalación del compositor, B1-04 y B1-05.
4. Corregir invalidación y ciclo de vida de superficies, B1-06.
5. Consolidar cambios locales y validación del paquete, B1-08 y B1-09.
6. Completar examen independiente de calibración e identidades de tracking.
7. Realizar una ronda corta por flujo de interfaz y medir memoria de proyectos grandes.
8. Ampliar aceleración a otras figuras y equipos, usando los criterios visuales ya fijados.

## Revisión posterior de los siete riesgos (30 de diciembre de 2026)

Ver [auditoría de siete puntos](auditoria-siete-puntos-2026-12-30.md). Se comprobaron las mejoras actuales con 293 pruebas existentes correctas. Dos pruebas adicionales reproducen un fallo de publicación de lecturas antiguas de calibración del mismo medio (S7-01), diferente del cruce entre proyectos ya corregido. No se deben reabrir como funcionalidades ausentes los otros arreglos que el informe confirma.

## Límites y coste de esta auditoría

Se usaron lecturas y búsquedas acotadas, inventario Git y documentación local. No se hizo un análisis de dependencias en internet, revisión de seguridad especializada ni medición actual de rendimiento. No se afirma que todas las pruebas existentes pasen hoy. Tampoco se midió el consumo total del equipo durante esta revisión.

La cifra anterior de 10 segundos corresponde a una exportación AMD de Recording 9 desde la app. La referencia de 58,7 segundos pertenece a una medición anterior. Son evidencia de potencial, no un ensayo pareado reciente de todos los motores. SSIM global 0,9925 no garantiza igualdad de las visualizaciones.

El informe entrega un orden de corrección y criterios verificables. Ningún hallazgo se marca corregido por haberlo documentado.

## Estado del bloque de exportación (28 de diciembre de 2026, tarde)

- **B1-02 y B1-03.** El compositor AMD aparte ya no se usa. El motor rápido decodifica con FFmpeg, pone los dibujos en Rust (`crates/frame-compose`) y codifica con la tarjeta disponible (NVIDIA, Intel o AMD) o la CPU. Un enlace de jugadores con anillos se calcula entero en Rust (`link-clip.ts`, `link.rs`); el resto del catálogo va por capas dibujadas por el lienzo real (`layer-reader.ts`). Lupa, arrastrador, video girado o con bandas siguen por el exportador habitual.
- **B1-04.** El historial guarda por qué se usó otro motor (`fallback`). Un fallo del motor rápido se repite con el habitual, y uno del codificador, con la CPU.
- **B1-05.** No hay ejecutable extra que instalar.
- Comprobado en una Radeon Vega 8: 73 de las 76 visualizaciones por capas contra el habitual en la app, con y sin animaciones. Las otras tres son la lupa y el arrastrador (motor habitual) y Superficie (sin datos de prueba). **NVIDIA e Intel no se han probado en un equipo real.**

## Estado del bloque de rendimiento (28 de diciembre de 2026, noche)

Medido en un Ryzen 5 3500U con 6 GB, compilación de desarrollo, Recording 9.

- **B1-06, superficies.** Solo quedan en memoria las de la secuencia abierta; una versión reimportada reemplaza a la anterior y una lectura fallida se reintenta a los 5 s. Con pruebas automáticas de la lectura; **sin probar con un archivo de superficie real**.
- **Tracking y cancha.** Cada panel y cada exportación avisa de lo que usa (`core/utils/result-holds.ts`). Sin uso, se suelta a los 10 s. Antes quedaban cargadas todas las secuencias abiertas, incluso con el proyecto cerrado.
- **Dibujos fuera de su tiempo.** Dejan de actualizarse hasta un segundo antes de entrar (`rendering/awake-range.ts`); las piezas de un grupo duermen juntas. Con 40 presets agregados: de 4,6 a 0,6 ms por cuadro y del 47 % al 40 % de ocupación de la interfaz. Los cuadros por segundo casi no cambian (25,7 y 27,4, dentro del ruido). Imágenes idénticas al saltar en los presets que se insertan solos.
- **Análisis mientras se reproduce o se edita.** Descansan tanto como trabajan (`tracking-engine/src/pacing.rs`) y corren con prioridad baja, igual que las conversiones y las miniaturas. Alternando con y sin cesión en el mismo análisis:

| Análisis | Cuadros por segundo | Pausas largas (p95) | Avance del análisis |
| --- | --- | --- | --- |
| Detectar jugadores | 17 → 24 | 119 → 87 ms | 32 % más lento |
| Calibrar la cancha | 23 → 25 | 141 → 90 ms | 19 % más lento |

  Sin análisis, en esa misma sesión, eran unos 35. Sin tocar la app, los análisis van a su ritmo normal.
- **Turnos.** Una calibración y una detección de clip completo a la vez; las demás esperan y se pueden cancelar (`tracking/turns.rs`). Calibrar y detectar a la vez sigue permitido: juntos tardan 117 s y por separado 146 s.

Pendiente:

- La reproducción sigue bajando durante un análisis: comparten la tarjeta gráfica.
- **B1-07**, la memoria al abrir proyectos grandes, no se tocó ni se midió.
- Una exportación completa tardó más de 3 minutos: resuelto, ver «Rarezas aclaradas».
- La app no se cerró una vez («failed to send message to the webview»): resuelto, ver «Cierre de la app».

## Estado del bloque de línea de tiempo (28 de diciembre de 2026, noche)

Objetivo: elegir, mover, recortar, agrupar y ordenar varios dibujos superpuestos, con un deshacer coherente.

- **Elegir varios.** Arrastrar en un hueco dibuja un recuadro y elige lo que toca; con Mayús se suma. La aguja se arrastra desde la regla, su cabeza o la fila del vídeo: antes también desde los huecos.
- **Recortar y mover juntos.** Recortar una barra elegida, o usar las flechas, cambia todas las elegidas lo mismo. Ninguna baja de un cuadro ni sale del vídeo. Las bloqueadas no se tocan.
- **Bordes.** El borde exterior de una barra elegida la movía en vez de recortarla: el asa ahora lo cubre.
- **Tiempos a la vista.** Al arrastrar se lee de cuándo a cuándo queda, cuánto dura y cuántas van con ella.
- **Orden.** Varios suben o bajan en bloque. Antes, dos vecinos se intercambiaban y quedaban igual.
- **Desagrupar** actúa sobre todos los grupos elegidos, también uno dentro de otro.
- **Deshacer.** Bloquear, ordenar o desagrupar varios es un solo paso, y repetir una flecha también (hasta un segundo sin pulsarla). Al deshacer o rehacer queda elegido lo que volvió y nunca algo que ya no existe.

Comprobado en la app con ratón y teclado reales, en una copia del proyecto y a 1280×720. Los eventos de codificación comparten el código, pero solo tienen pruebas automáticas.

Pendiente:

- Un gesto en un hueco se perdió en dos pasadas: ver «Rarezas aclaradas».
- Al recortar un grupo desplegado, sus piezas se acomodan al soltar, no mientras se arrastra.
- Una fila puede verse vacía si solo tiene dibujos de otro momento del vídeo: las barras conservan su fila a propósito.

## Cierre de la app (28 de diciembre de 2026, noche): resuelto

- **Causa.** Tauri usa una ventana interna («Tao Thread Event Target») para recibir avisos de sus otros hilos. `taskkill` sin `/F` manda el cierre a la ventana que esté por delante; si era esa, se destruía, Tobby seguía abierto y ya ningún cierre funcionaba. Reproducido a voluntad poniéndola por delante o mandándole el cierre.
- **Arreglo.** `desktop/src-tauri/src/close_guard.rs`: esa ventana ya no acepta el cierre y se lo pasa a la principal, que guarda antes de salir. Si aun así Tauri no puede cerrar con todo guardado, la interfaz pide `quit_now` y la app termina.
- **Comprobado en la app.** Cierre a la ventana interna (3 veces), `taskkill` con ella por delante, cierre normal, y Tauri simulando no responder con un cambio recién hecho: siempre cierra, y el cambio queda en disco.

## Rarezas aclaradas (28 de diciembre de 2026, noche)

- **Exportación de más de 3 minutos: fallo real, corregido.** Tras cancelar una detección de jugadores (o si fallaba), el reproductor volvía a cargar el tracking más de 20 veces por segundo hasta cerrar la app. Cargar anotaba el estado del proceso cancelado, y esa anotación disparaba otra carga. Gastaba más de dos núcleos en reposo y frenaba todo. Arreglo en `playback-panel.component.ts` y `automated-tracking-data.service.ts`, con prueba. Medido con Recording 9 justo después de cancelar: en reposo, de unos 2,4 núcleos a 0,2; exportar, de unos 190 s a 50 s. Minimizar o tapar la ventana no frena la exportación.
- **Gesto perdido en un hueco: causa encontrada y corregida.** El texto de la línea de tiempo se podía seleccionar; al arrastrar sobre texto seleccionado, el navegador iniciaba su propio arrastre y anulaba el gesto. Con el texto seleccionable falla 21 de 21 ciclos; con `user-select:none`, 0 de 23. Uno de los dos casos, un clic suelto, no se pudo reproducir.
- **Las 15 pruebas de interfaz que fallaban** estaban desactualizadas: textos, menús y cantidades que cambiaron a propósito. Ninguna escondía un fallo de la app.

## Registro de recuperación del guardado (28 de diciembre de 2026, noche)

Añadido por Codex (`recovery-writer.ts`): cada cambio se anota en el almacén de la app antes de escribirlo en el proyecto, y lo pendiente se aplica al reabrir. Revisado y corregido:

- **Guardado sin confirmar.** Tras anotar, volvía a leer la nota; si llegaba vacía, no escribía nada y lo daba por guardado. Ahora escribe lo que tiene en memoria.
- **Una nota inservible impedía abrir el proyecto para siempre.** Ahora se aparta sin borrarla, se avisa y se recupera lo demás. Con el disco lleno o sin permiso no se aparta nada: el aviso dice qué revisar y se reintenta al reabrir.
- **Coste.** De cinco llamadas a tres por guardado, y el almacén de la app usa WAL como la base del proyecto. Lo que añade el registro baja de 41 a 13 ms por guardado (medianas, en sesiones distintas).
- **Comprobado en la app.** Base del proyecto bloqueada desde fuera, un cambio, app terminada a la fuerza: al reabrir, el cambio está y no quedan notas.

El aviso de un guardado fallido se rehízo en el bloque de interfaz.

## Estado del bloque de interfaz (28 de diciembre de 2026, noche)

Recorrido en la app real a 1280×672 (la pantalla de uso) y 900×560 (el mínimo), con capturas, ratón y teclado.

- **Errores.** Un solo componente, `tb-message`, en los 14 paneles y ventanas que tenían su propio aviso. Dice qué pasó y qué hacer (`core/utils/describe-error.ts`) y guarda el texto técnico en «Detalle». Las notificaciones usan el mismo traductor.
- **Guardado fallido.** Antes, «Error inesperado». Ahora dice por qué, que el cambio no se ha perdido y que se reintenta solo. Comprobado bloqueando la base de una copia: avisa y, al soltarla, el cambio queda escrito.
- **Esperas.** Una sola rueda (`tb-spinner`) en mensajes, ventanas de progreso y Explorador.
- **Ventanas.** Base común `tb-dialog`: título fijo, contenido con desplazamiento y botones siempre a la vista. La usan Ajustes de captura, Preparar contenedor y Descripción del clip; las dos últimas eran blancas.
- **Explorador.** Usa los colores, la letra, los iconos y las medidas del resto. Ocupa toda la ventana: antes asomaba la línea de tiempo.
- **Captura y Exportar.** Botones por importancia, estado de la fuente explicado, campos alineados, y nombres largos con puntos suspensivos en vez de desplazamiento lateral.
- **Centro de avisos.** Errores y advertencias vuelven a tener su color.
- **Teclado.** Las flechas pasan de un menú de la cabecera a otro y el nuevo recibe el foco; Escape cierra los ajustes de captura, los menús y las ventanas del Explorador, que ahora enfocan su campo al abrirse. Con Tab se recorren en orden los controles, con el foco visible.

Pendiente:

- No se probaron con uso real la captura con cámara, el modo «Paneles libres» ni la pantalla táctil.
- La app mezcla «vídeo» y «video», y el inglés solo cubre una parte de los textos.
- Presentación, segunda pantalla y Showcase quedan para el bloque 7.
