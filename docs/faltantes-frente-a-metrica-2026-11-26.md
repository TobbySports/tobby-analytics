# Lo que le falta a Tobby frente a Metrica Nexus · 26 de noviembre de 2026

Comparación del código reconstruido de Nexus (`metrica-nexus-research/reconstructed/src/app`) con el código actual de Tobby (`frontend/src/app`, `desktop/src-tauri`). Complementa a [cobertura-frente-a-metrica-2026-11-16.md](cobertura-frente-a-metrica-2026-11-16.md), que revisó la presencia de funciones por etiquetas y menús.

**Pasadas realizadas:**

1. Primera pasada (módulos/servicios/paneles/atajos) — 26 noviembre 2026.
2. Pasada exhaustiva (1620 claves de texto de Metrica × código de Tobby) — 27 noviembre 2026. Aclaró varios puntos del informe original: algunas funciones dadas por faltantes están implementadas en Tobby con texto diferente.

---

## 1. Falta, y es grande (aplazado a propósito)

| Qué | En Nexus | En Tobby |
|---|---|---|
| Tracking de jugadores | `player-tracking.service.ts` (1765 líneas): detección, seguimiento, equipos | `player-tracking.service.ts` de 5 líneas (vacío). Los detectores se prueban fuera de la app |
| Tracking / calibración de cancha | `field-tracking.service.ts` (854), automático y manual (`manual-field-tracking-layout`) | Vacío (5 líneas); menús «próximamente». Herramienta manual y cuaderno HRNet fuera de la app |
| Datos de tracking automático (ATD) | `automated-tracking-data.service.ts` (366) | Vacío (5 líneas) |
| Surface | `surface.service.ts` (240), `surface(s)-layout` | No existe |
| Otros deportes | Campos de NFL/NCAA, béisbol, básquet | Solo fútbol (la pestaña «Tracking de Campo» del tablero no existe) |

Dependen de esto: 13 de las 70 visualizaciones, las variables de velocidad y distancia, y 6 atajos de tracking.

---

## 2. Falta en la codificación (no depende del tracking)

### 2a. Ajustes de evento y de etiqueta

| Qué | En Nexus | En Tobby |
|---|---|---|
| **Ajustes de evento** | `coding-event-layout`: color del evento, etiquetas del evento, notas | Solo notas (desde la tabla). No se puede cambiar el color de un evento ni **editar sus etiquetas** después de creado: `pressTag` solo agrega al último evento |
| **Ajustes de etiqueta** | `coding-tag-layout`: atajo, grupo de etiqueta (o sin grupo / nuevo), tipo de inserción (antes / después del código), «siempre activa» | No hay panel. La lógica de inserción existe (`pressTag` lee `insertionType`), pero la interfaz no deja elegirla: toda etiqueta nueva queda «antes del código» y sin grupo |
| Etiquetas de un código | «Etiquetas de secuencia» en los ajustes del código (`CodingCodeTagsComponent`) | Los ajustes del código no tienen esa sección (solo vínculos del panel) |
| Ajustes de texto estático | `coding-static-layout` | No hay panel de ajustes; se edita en el panel de codificación |
| Filtros como panel de ajustes | `coding-filters-layout` | Existe el bloque «Filtros» en la línea de tiempo (equivalente funcional) |

### 2b. Funciones del pad de codificación

| Qué | En Nexus | En Tobby |
|---|---|---|
| **Merge de secuencias** | Panel para combinar eventos de varios códigos en una secuencia nueva; control de orden, brecha máxima, condiciones de parada | `coding-merge-sequences.utils.ts` tiene la lógica (prueba pasa), pero no hay componente de UI. No se puede activar desde la interfaz |
| **Modos de selección** | Tres modos en el pad: «Selección de Eventos», «Selección de Etiquetas», «Selección de Estáticos» | No hay selector de modo; el pad siempre actúa sobre eventos |
| **Formas de campo** | Herramientas para insertar campo de fútbol (bordes/relleno), medio campo, portería, camiseta como elementos del pad | Tobby tiene formas genéricas (círculo, hexágono, triángulo) pero no las específicas de fútbol |
| **Ordenar en reversa** | Ordenar por número de eventos (inverso) y por color (inverso) en el pad | No encontrado |
| **Filtrar por texto** | Filtro de texto sobre los elementos del pad | No encontrado |

> **Corrección al informe del 26-nov:** los conectores (Absoluto, Activación, Desactivación) **sí están implementados** en `coding-pad.service.ts` y `coding-pad.component.ts`. El informe anterior los daba por faltantes.

---

## 3. Falta en la interfaz general

| Qué | En Nexus | En Tobby |
|---|---|---|
| **Atajos de teclado** | Usa 124 de sus 130 acciones | Tiene **95** acciones con binding (corrección: el informe anterior decía 80 basándose en un conteo sobre la ruta incorrecta del archivo). Faltan ≈ 29 que Nexus usa; 6 de ellas son de tracking |
| Pistas guiadas | `features/hints` (componentes) + `hint.service` | `hint.service.ts` existe (lo usa el organizador), pero no hay ningún componente que muestre las pistas |
| Ventanas de instancia única | `single-instance-popup` con anfitrión | El tipo `SingleInstancePopupType` está definido; el `single-instance-popup-layer.constants.ts` lo registra, pero no hay componente de anfitrión que lo dibuje |
| Selector de idioma | `language`, `language-mini` | `LanguageService` sin selector; casi toda la interfaz está escrita en español |
| Opacidad de video agrupado | `group-video-layout` | No encontrado |

> **Corrección al informe del 26-nov:** la navegación ±1 cuadro, ±1 s, ±5 s y ±15 s **sí está implementada** en Tobby: hay shortcuts en `shortcut-layout.model.ts` y botones en `playback-panel.component.ts` para todas estas acciones. El informe anterior las ponía como atajos faltantes.

Atajos que Nexus usa y Tobby no (sin contar tracking, ni los de navegación que ya existen):

- **General:** Enviar, Cerrar, Acercar, Alejar, Zoom 100 %, Ajustar a la vista.
- **Organizador:** Exportar como contenedor.
- **Línea de tiempo:** Imantar inicio/fin, Alinear inicio/fin.
- **Dibujos:** Traer al frente, Enviar atrás, Agregar pausa, Agrupar (estándar y con padre), Desagrupar, Expandir, Contraer, Guardar como preset, Ir a ajustes de croma.
- **Codificación:** Agregar código, Ver/ocultar códigos vacíos, Agregar etiqueta, Agregar imagen, Mostrar/ocultar vínculos.
- **Visualizaciones:** Agregar a la línea de tiempo, Nueva carpeta, Importar carpeta, Exportar carpeta.

---

## 4. Falta, pero excluido o para después

- **App del celular** (`home-mobile`, `mobile-layout`, `workspace-room.service`): viene más adelante. La sala de la PC ya está lista ([comunicacion-remota-2026-11-26.md](comunicacion-remota-2026-11-26.md)).
- **Cuenta, licencia y módulos** (`login`, `user`, `module-manager`, `profilwell.service` = cobro con Paddle, `cloud.service`).
- **Actualización de la app** (`update-app`).
- **Recorrido guiado** (`take-the-tour`), **asistente de ayuda** (`docsbot-widget`), **migración de Play 3** (`play3-to-nexus`).
- Herramientas internas de Nexus (`development`, `e2e-testing`, `analytics`).

---

## 5. Cubierto (con otro nombre o forma en Tobby)

Organizador, línea de tiempo de codificación y de dibujos, reproductor, segunda pantalla, Showcase (en ventana propia), exportación de video y contenedor (cola e historial en el mismo panel, en vez del panel `export-history` aparte), ajustes de descripción del clip, conversión de video, croma (en las opciones del lienzo), los 70 presets de visualizaciones y sus ajustes, Live con cámara, URL y RTMP, **Explorador** (implementado completo: `explorer.component.ts`, `explorer-search`, `explorer-workspaces`, etc.), inicio con recientes, notificaciones y comunicación con el celular (sin la app). **Navegación por frames/segundos** (±1 cuadro, ±1 s, ±5 s, ±15 s): implementada en shortcuts y botones. **Conectores en el pad** (Absoluto, Activación, Desactivación): implementados. **Plantillas de codificación** (guardar/cargar): implementadas en el pad.

---

## Orden sugerido

1. **Codificación: ajustes de evento y de etiqueta** (editar etiquetas y color de un evento; grupo, inserción y atajo de una etiqueta; etiquetas de un código). Es lo que más se nota al codificar un partido y no depende del tracking.
2. **Merge de secuencias** (UI): la lógica ya existe; solo falta exponer el panel.
3. **Modos de selección y formas de campo** en el pad de codificación.
4. **Atajos que faltan** (~23 sin tracking): la mayoría solo conecta acciones que ya existen.
5. **Pistas guiadas, anfitrión de ventanas, selector de idioma.**
6. **Calibración de cancha y tracking** (el bloque grande, ya en marcha fuera de la app).
