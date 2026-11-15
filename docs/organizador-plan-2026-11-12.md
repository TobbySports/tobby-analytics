# Organizador: qué vamos a hacer (12/11/2026)

## El objetivo

Que Tobby tenga un **Organizador** que funcione como el de Metrica: el panel donde están todas las secuencias del proyecto (videos, secuencias de codificación, clips) ordenadas en **carpetas**, con buscador, columnas, colores y clic derecho.

Hoy Tobby no lo tiene. Arriba solo hay un **desplegable «Secuencia»** y dos botones («Nueva secuencia» y «Añadir vídeo»). Por eso:
- no se pueden crear ni ver carpetas;
- no se puede renombrar, copiar, mover, duplicar ni borrar una secuencia;
- «Guardar Clip en la Carpeta Seleccionada» no tiene dónde elegir la carpeta.

## Lo que ya tenemos y lo que falta

Revisé el código de Metrica (unas 8.000 líneas entre pantalla y servicios) y lo comparé con el de Tobby.

| Pieza | En Metrica | En Tobby |
|---|---|---|
| **Servicio del organizador** (carpetas, recortes, copiar, cortar, pegar, borrar, ordenar, anterior/siguiente, reparar y restaurar) | `organizer.service`, 1.949 líneas | **Ya está** en lo esencial (1.051 líneas, con pruebas) |
| **Tabla** (árbol, selección, arrastrar, editar el nombre en la celda) | componente de tabla | **Ya está** (`core/components/table`) |
| **Utilidades** (ancestros, descendientes, mover dentro del árbol, errores) | varios archivos | **Ya están** |
| **El panel** (lo que se ve y los menús) | `organizer.component`, unas 2.200 líneas, más las celdas | **Falta**: es la etapa 1 |
| **Importar contenedor o lista** de otro proyecto | `organizer-service-import.utils`, 1.032 líneas | Falta: etapa 3 |
| **Sincronizar varias ventanas** (`data-ipc-sender/receiver`) | sí | Falta: etapa 4 |

## ¿Va en Rust o en TypeScript?

**Casi todo va en TypeScript.** En Metrica, el organizador casi no le pide nada al sistema operativo. Lo que sí necesita archivos o FFmpeg, Tobby ya lo tiene en Rust:

| Necesidad | Comando en Rust | Estado |
|---|---|---|
| Leer duración y datos de un video | `probe_media` | ya existe |
| Convertir un video | `convert_video_start` | ya existe |
| Copiar, mover o borrar archivos | `copy_file`, `move_path`, `remove_path` | ya existen |
| Abrir una carpeta en Windows | `open_folder` | ya existe |
| Reparar o restaurar un proyecto | `repair_workspace`, `restore_workspace_repair_backup` | ya existen |
| **Mostrar el archivo seleccionado** en el Explorador | `explorer /select` | **nuevo** (chico) |
| **Recortar un video** a un archivo nuevo (sin recodificar) | FFmpeg `-c copy` | **nuevo** (chico) |
| Ventanas extra (segunda pantalla, showcase) y avisos entre ventanas | ventanas de Tauri y eventos | **nuevo** (etapa 4) |

## Las etapas

### Etapa 1: el panel Organizador (solo TypeScript) ← empezamos acá

Un panel nuevo **«Organizador: *nombre del proyecto*»** que reemplaza al desplegable «Secuencia».

**Lo que se ve**
- Una tabla en **árbol** con carpetas que se abren y se cierran.
- Columnas siempre visibles: **color** (el punto), **Nombre** (con ícono por tipo) y **Duración**.
- Columnas a elección (clic derecho en vacío → Columnas): FPS, Resolución, Notas, Etiquetas, Ruta del archivo y Última modificación.
- Íconos por tipo:
  - 📁 carpeta;
  - 🎞 video o clip;
  - ☰ secuencia de codificación;
  - 🖼 diapositiva;
  - ⬚ tablero táctico.
- La secuencia abierta aparece **resaltada**.
- Los videos con problemas (archivo que falta, formato raro) se marcan con error o advertencia.
- Un **buscador** que filtra por nombre, notas o etiquetas.

**Cómo se usa**
- **Doble clic o Enter:**
  - sobre una secuencia, la abre en el reproductor;
  - sobre una carpeta, **entra** en ella (se ve solo su contenido, igual que Metrica).
- **⤴ o Retroceso** sube de carpeta. Arriba se muestra la ruta (`/Partido 1/Goles`).
- **Arrastrar filas** para reordenar o para meterlas en una carpeta (un solo paso de deshacer).
- **Arrastrar videos desde Windows** los importa en la carpeta abierta.
- **Renombrar** en la misma celda, o con F2 o Ctrl+R.
- **◐** muestra u oculta los elementos marcados como ocultos.

**Menús**
- **⊕ Nuevo elemento:** importar video como clip (Ctrl+I), nueva carpeta (Ctrl+/) y nueva secuencia de codificación (Ctrl+Shift+C). Diapositiva y tablero táctico aparecen pero deshabilitados, porque el reproductor de Tobby todavía no los muestra.
- **≡ del panel:** abrir proyecto, nuevo proyecto y mostrar el proyecto en el explorador.
- **Clic derecho en vacío:** nuevo elemento, pegar, mostrar ocultos y columnas.
- **Clic derecho sobre uno o varios elementos:**
  - Abrir y Renombrar;
  - Cortar, Copiar, Pegar y Duplicar;
  - Duplicar en una nueva carpeta;
  - Color (8 colores) y Visible;
  - Exportar como vídeo (abre el panel Exportar);
  - Convertir vídeo y Mostrar en carpeta;
  - Eliminar (pide confirmación).

**Atajos** (con el foco en el organizador): Supr, F2/Ctrl+R, Ctrl+X/C/V/D, Ctrl+Alt+D, Ctrl+Alt+T, Ctrl+I, Ctrl+/, Ctrl+Shift+C y Retroceso.

**Todo pasa por el servicio que ya existe**, así que deshacer y rehacer funcionan igual que en el resto de la app.

**Cómo encaja en la app**
- El panel entra en la disposición de paneles, arriba a la derecha.
- Cuando el proyecto no tiene ninguna secuencia abierta, el organizador se muestra solo, para poder elegir o crear una.
- Se sacan el desplegable «Secuencia» y los dos botones de arriba.

**Estado al 12/11: etapa 1 terminada**
- El panel está conectado: entra en la disposición arriba a la derecha y, sin secuencia abierta, se muestra solo. Se sacaron el desplegable «Secuencia» y los dos botones. Se carga en diferido (23,4 kB aparte; la carga inicial no crece).
- Se revisó contra la lógica de Metrica (como referencia de comportamiento; el código y las APIs son de Tobby) y se ajustó:
  - **Columnas fijas** como en Metrica: color, nombre, duración, FPS, resolución, notas, etiquetas, ojo de visibilidad, ruta y última modificación. Notas y etiquetas se editan en la celda; el ojo cambia la visibilidad en la fila. Se quitó el selector de columnas (no existe en Metrica).
  - **Punto de color**: abre el selector sólo si la fila ya está seleccionada y cambia sólo ese elemento. El color y la visibilidad salieron del menú.
  - **Menú de elementos** en el orden de Metrica: Eliminar primero; Abrir sólo con uno; Cerrar sólo sobre la secuencia abierta; Pegar oculto si no hay nada copiado; Nuevo elemento y Ver ocultos sólo con uno; Exportar oculto si no hay video; Convertir oculto si falta el archivo, con aviso si conviene convertir.
  - **Menú en vacío**: Pegar (si hay algo copiado), Nuevo elemento y Ver/Ocultar ocultos.
  - **Nuevo elemento** en el orden de Metrica: importar vídeo, importar imagen, diapositiva, tablero, carpeta y secuencia de codificación. Imagen, diapositiva y tablero quedan deshabilitados hasta que el reproductor los muestre.
  - **Navegación**: al subir de carpeta queda seleccionada la carpeta de la que se salió; la ruta se muestra siempre (`/` en la raíz).
  - **Duplicar** deja cada copia junto a su original; **Duplicar en una nueva carpeta** la crea en la carpeta abierta y la deja lista para renombrar, igual que **Nueva carpeta**.
  - **Atajos** con las teclas de la disposición de Tobby (las de Metrica): Ctrl+Supr eliminar, Ctrl+R renombrar, Ctrl+7 o Ctrl+/ nueva carpeta, Ctrl+X/C/V/D, Ctrl+Alt+D, Ctrl+Alt+T, Ctrl+I, Ctrl+Mayús+C, Ctrl+M, Ctrl+Alt+C, Ctrl+Alt+S y Retroceso. **Sólo actúan con el foco en el organizador**, así no chocan con los del lienzo.
  - **Mostrar ocultos** se guarda como preferencia de la app.
  - La ruta del archivo (o «Falta el archivo») aparece en la barra de estado al pasar por una fila; los videos con error o advertencia cambian de ícono.
  - Importar vídeo (menú, Ctrl+I, menú nativo y **soltar archivos desde Windows**) los pone en la carpeta abierta.
- **Corrección en la tabla** (`core/components/table/services/table-state.ts`): una selección pedida antes de que llegaran sus filas se perdía (por eso, al subir de carpeta, la carpeta no quedaba seleccionada). Ahora se completa cuando llegan.
- **Diferencia que se mantiene a propósito**: en Tobby, un video importado es una secuencia de codificación con video (así funciona el reproductor), no un «clip» separado como en Metrica.
- **Pruebas**: 17 del panel y 2 de la tabla; suite completa de 39 archivos y 547 pruebas aprobada; build aprobado (carga inicial 515,74 kB, sin cambios por el organizador).
- **Verificado en la app real** (release, WebView2): panel solo sin secuencia, sin desplegable; carpeta nueva en modo renombrar; doble clic entra y muestra la ruta; importar vídeo cae en la carpeta abierta y queda resaltado; subir deja la carpeta seleccionada; menú contextual en el orden de Metrica; Ctrl+D duplica sólo con el foco en el organizador y Ctrl+Z lo deshace; Ctrl+R renombra en la celda; buscador; columnas.
- No probado en la app: arrastrar filas para mover (cubierto por la tabla y sus pruebas), cortar y pegar entre carpetas con el ratón, y el selector de color.

### Etapa 2: lo chico de Rust
- «Mostrar en carpeta» con el archivo **marcado** en el Explorador.
- **Recortar vídeo**: guardar un tramo como archivo nuevo.
- **Enlazar vídeo**: volver a encontrar un video que se movió de lugar (diálogo + `probe_media`).

**Estado al 12/11: etapa 2 terminada**
- **Rust** (comandos propios de Tobby):
  - `reveal_in_folder`: abre el Explorador con el archivo marcado (`explorer /select,"C:\…"`). La ruta se pasa con barras invertidas y entre comillas: con `/` el Explorador abría el Escritorio, y con espacios partía la ruta.
  - `trim_video_start`: guarda un tramo como archivo nuevo (H.264 + AAC, `-ss` antes de `-i`, `faststart`), con progreso y cancelación como la conversión. Se recodifica en vez de `-c copy` porque con copia el corte cae en el fotograma clave anterior y el tramo no empieza donde debe.
- **Servicio** (`video-conversion.service.ts`):
  - `trimTimelineVideo` guarda el tramo visible en `videos/` del proyecto. La secuencia pasa a usar ese archivo y conserva sus tiempos (eventos y dibujos no se mueven: `fromTime = −inicio`).
  - `linkTimelineVideo` hace lo de Metrica:
    - el mismo archivo no hace nada;
    - si los fps o la duración no coinciden (más de 1 s de diferencia), muestra «El video no coincide» y no cambia nada;
    - si coincide, cambia todas las secuencias que usaban el archivo anterior.
  - **Corrección**: convertir, recortar y enlazar guardaban directo en la base, así que el organizador seguía mostrando la ruta vieja y no se podía deshacer. Ahora los tres pasan por el organizador: la lista se actualiza al momento, y deshacer y rehacer funcionan en un solo paso.
- **Organizador**:
  - «Convertir vídeo…» hace lo de Metrica:
    - una secuencia fuente se convierte entera;
    - de un recorte se guarda sólo su tramo, con la confirmación «Recortar vídeo» si el video no necesitaba conversión.
  - Nuevo «Enlazar vídeo…» (Ctrl+Alt+L), justo después de Convertir. También aparece cuando falta el archivo.
  - El ícono ⛔ enlaza y el ⚠ convierte.
  - «Mostrar en carpeta» marca el archivo.
  - Textos nuevos en `es.json` y `en.json` (`play.popups.confirmTrim`, `play.popups.linkVideo`, `dialogs.linkVideo`).
- **Pruebas**:
  - 6 nuevas del panel y del servicio: tramo, ruta, coincidencia, recortar o convertir, recortar de punta a punta con deshacer, enlazar, íconos y mostrar en carpeta.
  - 2 nuevas en Rust (una con FFmpeg real: el recorte dura lo pedido).
  - Suites completas: Angular 39 archivos y 553 pruebas; Rust 41. Build aprobado (carga inicial 515,76 kB, sin cambios).
- **Verificado en la app real** (release, WebView2):
  - Un recorte de 10 s (0:20–0:30) pidió confirmación y en 31 s generó `videos/match1080-recortado-….mp4` (H.264 1920x1080 + AAC, 10,0 s según ffprobe). La línea de tiempo del recorte sigue en 0:20–0:30 y reproduce el archivo nuevo.
  - Enlazar con otro video (20 s): aviso, sin cambios.
  - Enlazar con el mismo video movido: las 5 secuencias que lo usaban pasan a la ruta nueva; el recorte guardado conserva su archivo. Deshacer y rehacer funcionan.
  - Mostrar en carpeta: el Explorador abre la carpeta con el archivo enfocado, también con espacios en la ruta.
- **Visto en la prueba (pendiente, sin corregir)**:
  - Tobby permite eventos de **0 s** y crea recortes de 0 s con «Crear recortes del filtro».
  - Una secuencia así muestra la regla desde 0:00 y todo el video en el carril de medios, que es lo que se ve en la captura del 12/11.
  - **Revisado contra Metrica (12/11):**
    - **Crear un evento de 0 s es igual en Metrica.** La fábrica de eventos es la misma: con «antes» = 10 s y «después» = 0 s (lo que trae un código nuevo), si se marca en 0:00 el evento va de 0:00 a 0:00. Lejos del inicio no pasa: si se marca a los 0:30, va de 0:20 a 0:30.
    - **Recortes de 0 s también en Metrica:** `_buildSelectedCutouts` no filtra por duración.
    - **La línea de tiempo** de una secuencia corta muestra al menos 30 s (`minLengthToPan` en Metrica). Por eso la regla llega a 0:30 aunque la secuencia dure 0 s.
    - **Diferencia 1, editar los tiempos:** si al editar el fin queda en el inicio o antes, Metrica lo lleva a **1 cuadro** de duración. Tobby da error «El intervalo del evento no es válido» (`coding.service.ts`, `setEventInterval`).
    - **Diferencia 2, nombre de los recortes:** Metrica los llama «Código - N» (N es el orden del evento dentro de su código) y los ordena por inicio. Tobby los llama sólo «Código», así que salen varios «Gol» iguales.
    - **Diferencia 3, color de los recortes:** Metrica usa el color del evento si lo cambiaron a mano y, si no, el color del código. Tobby usa siempre el color del evento.

### Etapa 3: contenedores
- **Exportar como contenedor** y **Importar contenedor/lista de reproducción**, para llevar carpetas con sus clips de un proyecto a otro.

### Etapa 4: varias ventanas
- Abrir el reproductor en **otra ventana o en un segundo monitor**, y la presentación (showcase).
- **Sincronizar** entre ventanas lo que cambia: elementos, selección, carpeta abierta, secuencia abierta. Es lo que en Metrica hacen `data-ipc-sender` y `data-ipc-receiver`.

### Después del organizador
- **Grabar Clip (R)** y **Guardar Clip (S)**, incluidas las versiones «en la carpeta seleccionada» y los «Ajustes de Guardar Clip…», como en Metrica.

## Cómo lo vamos a probar
1. Pruebas automáticas del panel: abrir y entrar en carpetas, subir, buscar, renombrar, mover arrastrando, copiar y pegar, duplicar, borrar con deshacer, y atajos.
2. Compilar la app, reiniciarla y probarla con un proyecto real: crear carpetas, meter clips, codificar y crear recortes que caigan en la carpeta.
