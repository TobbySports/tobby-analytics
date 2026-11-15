# Lo que falta en Tobby · 11 de noviembre de 2026

Inventario de todo lo pendiente al cierre del día, ordenado por tipo. Sale de [pruebas-y-pendientes-2026-11-11.md](pruebas-y-pendientes-2026-11-11.md), de [services-pendientes.md](services-pendientes.md) y de lo hecho después (controles, componentes generales y tabla).

Prioridad: **P1** afecta el uso normal o puede perder trabajo; **P2** molesta, confunde o falta para un flujo importante; **P3** detalle o mejora.

## Resumen

| Tipo | Abiertos | P1 | P2 | P3 |
|---|---|---|---|---|
| Fallos de la auditoría | 13 | 1 | 5 | 7 |
| Pruebas y mediciones sin hacer | 11 | 3 | 6 | 2 |
| Componentes generales (`core/components`) | 5 | 1 | 3 | 1 |
| Pantallas (comparadas con Metrica) | 10 | 3 | 4 | 3 |
| Servicios y funciones | 7 | 2 | 3 | 2 |
| Distribución | 6 | 2 | 3 | 1 |
| **Total** | **52** | **12** | **24** | **16** |

Aplazado a propósito (no se cuenta): tracking automático y manual, Surface y lo que depende de ellos.

**Antes que nada:** todo el trabajo desde el commit «Migrar frontend de Svelte a Angular» está **sin commit** (cientos de archivos nuevos o cambiados). Un error de disco o un cambio equivocado lo puede perder. Conviene hacer commits por bloque (servicios, controles, componentes, tabla, exportación) antes de seguir.

## 1. Fallos de la auditoría que siguen abiertos

Los números son los de la auditoría del 11 de noviembre.

| # | Problema | Estado | Qué falta | Dónde | Prioridad |
|---|---|---|---|---|---|
| 1 | La app a veces no se cierra | Salida de emergencia 8 s después de `ExitRequested` | Reproducir con la ventana minimizada y medir 20 cierres seguidos | `desktop/src-tauri/src/lib.rs` | P1 |
| 7 | Convertir es lento (0,32× tiempo real en 1080p) | La barra ya muestra «Preparando…» | Probar el codificador por hardware de AMD (`h264_amf`) o un preset más rápido | `video_conversion.rs` | P2 |
| 13 | Arranque en frío lento de FFmpeg (14 s el primer `probe`) | Sin cambios | Build reducida de FFmpeg (los binarios pesan 228 MB cada uno) | `desktop/src-tauri/binaries/` | P2 |
| 15 | Textos en inglés o sin tildes | Traducidos los conocidos | Quedan «New coding sequence», detalle de JSON inválido en inglés y títulos de diálogos de archivos en inglés | organizador, `core-db`, `file-dialog.service.ts` | P2 |
| 22 | Formas distintas de aplicar cambios | Inspector, chroma y Exportar ya usan el protocolo común | Falta el panel de codificación (sigue con `ngModel`) | `coding-pad.component.html` | P2 |
| 30 | No hay generador de formularios de opciones | Hay controles compartidos | Generador a partir de la definición de cada opción (como `group-box-form`); lo piden las pantallas de transiciones y texto | `core/components/controls` | P2 |
| 16 | Restaurar con el proyecto abierto | Sin cambios | Que el comando lo rechace si el proyecto está abierto | `workspace_files.rs` | P3 |
| 18 | Compartir en vivo: cierre abrupto | Sin cambios | Enviar trama de cierre; probar entre dos equipos | `communication.rs` | P3 |
| 21 | SQLite síncrono en el hilo principal (hasta 135 ms) | Sin cambios | Volver asíncronos los comandos | `workspace_databases.rs` | P3 |
| 33 | Menú contextual sin usar | Ya está en dibujos y eventos | Falta en secuencias, organizador y panel de codificación | varias | P3 |
| — | Herramientas de un clic: doble clic crea dos dibujos | Sin cambios | Ignorar el segundo clic del doble clic | lienzo | P3 |
| — | El rectángulo nace con relleno negro opaco; el radar nace chico y tenue | Sin cambios | Valores iniciales más útiles | `annotation-editor.service.ts` | P3 |
| — | Paquete inicial en 510,9 kB (aviso de 500 kB) | Medido | Revisar qué parte compartida creció o subir el límite | `angular.json` | P3 |

## 2. Pruebas y mediciones que faltan

| Qué | Por qué importa | Prioridad |
|---|---|---|
| Exportar un **partido real de 1080p** en release | La medición de hoy (211 s para 60 s) fue con una grabación de pantalla casi estática; un partido pesa mucho más | P1 |
| Exportar **con audio** | El audio viene desactivado por defecto; nunca se probó en la app | P1 |
| 20 cierres de la app, con ventana minimizada (pendiente 1) | Confirmar que ya no quedan procesos fantasma | P1 |
| Memoria de FFmpeg y GPU al exportar 1080p (pendientes 6 y 14) | Objetivo de 4 GB | P2 |
| Prueba visual de shaders, oclusión y chroma con video real | Las pruebas automáticas usan GPU simulada | P2 |
| Cámara 1080p real y grabación completa desde la ventana | La webcam disponible llega a 720p | P2 |
| Compartir en vivo entre dos dispositivos | Solo se probó en el mismo equipo; 2 de 5 corridas fallaron sin causa conocida | P2 |
| PC con 4 GB físicos y disco HDD | Es el equipo objetivo | P2 |
| iPad con Camo | Falta instalar Camo Studio | P2 |
| Selector de color nativo dentro de WebView2 | Confirmar que la vista previa llega mientras se elige | P3 |
| Cobertura de pruebas en porcentaje | Requiere `@vitest/coverage-v8` | P3 |

## 3. Componentes generales (`core/components`)

Hechos: controles (número, color con opacidad, posición, desplegable), centro de notificaciones, ventana bloqueante, menú contextual, barra de estado y tabla.

| Componente | Qué hace en Metrica | Qué necesita | TS / Rust | Prioridad |
|---|---|---|---|---|
| Línea de tiempo (`timeline`) | Carriles gráficos con zoom, arrastre y edición; base de las líneas de codificación, dibujos y captura | Componente grande (~2.500 líneas en Metrica); tira de miniaturas y forma de onda del audio | TS + Rust (forma de onda con FFmpeg; miniaturas ya existen) | P1 |
| Ventanas de instancia única (`single-instance-popup`) | Novedades, renombrar, ajustes de captura y transmisión, guardar sesión, ítems inválidos al exportar, actualizar la app | El servicio existe; faltan el anfitrión y cada ventana. Novedades hoy es un panel suelto | TS | P2 |
| Selector de idioma (`language`, `language-mini`) | Cambiar el idioma de la interfaz | Antes, pasar los textos de las pantallas a `es.json`/`en.json` (hoy están escritos en español directo) | TS | P2 |
| Pistas de ayuda (`hint`) | Avisos que enseñan funciones la primera vez | El servicio existe; falta mostrarlas | TS | P2 |
| Piezas chicas (`tooltip-container`, `labelled-text`, `tool-bar`) | Ayuda emergente, texto con etiqueta, barras de botones | Hoy se usan atributos `title` y barras escritas a mano | TS | P3 |

## 4. Pantallas que faltan (comparadas con Metrica)

| Pantalla | Qué hace | Prioridad |
|---|---|---|
| Línea de tiempo de **codificación** | Pistas por código, barras de eventos, zoom, edición arrastrando | P1 |
| **Organizador** | Árbol de carpetas y secuencias con color, nombre editable y visibilidad (hoy es una lista desplegable) | P1 |
| **Captura en el lienzo** | La cámara en vivo como lienzo para codificar y dibujar (análisis en vivo de punta a punta) | P1 |
| Líneas de tiempo de **dibujos** y de **captura** | Ver y mover los dibujos y lo grabado en el tiempo | P2 |
| **Opciones**: transiciones, variables de texto, opciones de codificación | El motor de transiciones existe, pero no hay pantalla | P2 |
| **Explorador de proyectos** | Búsqueda, sesiones y soltar archivos | P2 |
| **Inicio** con proyectos recientes | Pantalla de bienvenida | P2 |
| Compositor del **nombre del archivo exportado** | Armar el nombre con fichas | P3 |
| **Presentación**: gestos táctiles y lista lateral | Uso con pantalla táctil | P3 |
| Icono de estado de **Compartir en vivo** | Ya está en la barra de estado como texto; falta el icono propio | P3 |

## 5. Servicios y funciones

| Qué | Estado | Prioridad |
|---|---|---|
| Análisis en vivo de punta a punta | La cámara se ve y se graba, pero no alimenta el reproductor ni la línea de tiempo | P1 |
| `user` (inicio de sesión) | No existe; sin sesión, varios almacenamientos por usuario no guardan nada (comportamiento heredado, hay que decidir) | P1 |
| `module-manager` | No existe; lo usan el explorador y la barra de estado de Metrica | P2 |
| Cliente propio de Compartir en vivo | Solo hay servidor; falta el cliente y definir seguridad fuera de la red local | P2 |
| Revisión de `chroma-key` | Funciona; falta la revisión pendiente de la fase 8 | P2 |
| Ordenar y paginar en SQLite desde Rust | Solo si las listas dejan de entrar en memoria | P3 |
| Avisos nativos de Windows | Opcional, para exportaciones largas | P3 |

## 6. Distribución

| Qué | Por qué | Prioridad |
|---|---|---|
| Instalar la CLI de Tauri (`@tauri-apps/cli`) | Arma el instalador y compila release con el frontend incluido sin pasos a mano | P1 |
| Instalador (`.msi`/`.exe`) con FFmpeg incluido | Hoy solo hay ejecutables de prueba | P1 |
| Identificador propio de la app | Sigue `com.tauri.dev` (afecta dónde se guardan los datos) | P2 |
| Firma del ejecutable | Windows SmartScreen bloquea apps sin firmar | P2 |
| Actualización automática (`tauri-plugin-updater`) | Necesita firma y un servidor de versiones | P2 |
| FFmpeg reducido | El instalador pesaría ~460 MB solo por FFmpeg (ver pendiente 13) | P3 |

## 7. Aplazado a propósito

- **Tracking** automático y manual: datos de jugadores, calibración de cancha, homografía y los renderers que los usan (estelas, fuera de juego, tamaño de equipo, seguimiento de marcadores). Los archivos de reserva están listados en `services-pendientes.md`.
- **Surface** (superficies de cancha): depende del tracking.
- Excluidos: ayuda en línea, recorrido guiado, migración de Play3, versión móvil, Sentry y herramientas de desarrollo de Metrica.

## Orden recomendado

1. **Commits** de todo lo hecho, por bloques.
2. **Pruebas P1**: exportar un partido 1080p con audio en release y los 20 cierres.
3. **Línea de tiempo** (componente + Rust para la forma de onda) y, sobre ella, la línea de tiempo de codificación.
4. **Organizador** como árbol, usando la tabla nueva.
5. **Distribución mínima**: CLI de Tauri, identificador propio e instalador.
6. Decidir el **inicio de sesión** (`user`) y el comportamiento sin sesión.
7. Ventanas de instancia única, pistas y, tras pasar los textos a traducciones, el selector de idioma.
8. Análisis en vivo de punta a punta.
