# Lo que le falta a Tobby frente a Metrica Nexus · 26 de noviembre de 2026

Comparación del código reconstruido de Nexus (`metrica-nexus-research/reconstructed/src/app`) con el código actual de Tobby (`frontend/src/app`, `desktop/src-tauri`). Complementa a [cobertura-frente-a-metrica-2026-11-16.md](cobertura-frente-a-metrica-2026-11-16.md), que revisó la presencia de funciones por etiquetas y menús.

**Pasadas realizadas:**

1. Primera pasada (módulos/servicios/paneles/atajos) — 26 noviembre 2026.
2. Pasada exhaustiva (1620 claves de texto de Metrica × código de Tobby) — 27 noviembre 2026. Aclaró varios puntos del informe original: algunas funciones dadas por faltantes están implementadas en Tobby con texto diferente.
3. Verificación contra el código actual — 27 noviembre 2026 (tarde). Pasaron a «implementado» los ajustes de evento y de etiqueta, las etiquetas de un código, la fusión de secuencias y las formas de cancha del pad; se corrigió el conteo de atajos (80 de 130 conectados).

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

> **Verificado contra el código el 27-nov (tarde).** Varias faltas de las pasadas anteriores ya se implementaron; quedan en la tabla de «Ya implementado» con su evidencia.

### 2a. Sigue faltando

| Qué | En Nexus | En Tobby |
|---|---|---|
| **Modos de selección del pad** | Tres modos: «Selección de Eventos», «Selección de Etiquetas», «Selección de Estáticos» | No hay selector de modo; el pad siempre actúa sobre eventos |
| **Ordenar en reversa** | Ordenar por número de eventos y por color, en orden inverso | No encontrado en el pad (solo «Ordenar en cuadrícula») |
| **Filtrar por texto en el pad** | Filtro de texto sobre los elementos del pad | No encontrado |
| Ajustes de texto estático | `coding-static-layout` | No hay panel de ajustes; se edita en el panel de codificación |
| Filtros como panel de ajustes | `coding-filters-layout` | Existe el bloque «Filtros» en la línea de tiempo (equivalente funcional) |

### 2b. Ya implementado (estaba como faltante)

| Qué | Dónde está en Tobby |
|---|---|
| Ajustes de evento: color y etiquetas de un evento ya creado | Inspector: `app.html:129` (color, `setEventColor`) y `app.ts:602` (etiquetas, `setEventTags`); notas desde la tabla de eventos |
| Ajustes de etiqueta: grupo, tipo de inserción (incluida «Siempre activa») y atajo | `features/playback/element-settings/tag-settings.component.ts` |
| Etiquetas de un código («Etiquetas de secuencia») | `features/playback/element-settings/code-settings.component.ts` |
| Fusionar secuencias (merge) | Menú de la línea de tiempo de codificación: `timeline-panel.component.ts:605` (por códigos y por eventos) |
| Formas de cancha en el pad | Campo (bordes y relleno), Medio campo, Portería y Camiseta en `coding-pad.component.html` |
| Conectores del pad (Absoluto, Activación, Desactivación) | `coding-pad.service.ts` y `coding-pad.component.ts` |

---

## 3. Falta en la interfaz general

| Qué | En Nexus | En Tobby |
|---|---|---|
| **Atajos de teclado** | Usa 124 de sus 130 acciones | **80 de 130 con un manejador conectado** (conteo del 27-nov: acciones de `shortcut-actions.model.ts` usadas fuera de los modelos). La cifra de 95 de la pasada anterior contaba teclas asignadas en el modelo, no atajos que hagan algo |
| Pistas guiadas | `features/hints` (componentes) + `hint.service` | `hint.service.ts` existe (lo usa el organizador), pero ningún componente muestra las pistas |
| Ventanas de instancia única | `single-instance-popup` con anfitrión | Solo `single-instance-popup.service.ts` y sus tipos; ningún componente las dibuja |
| Selector de idioma | `language`, `language-mini` | `LanguageService` sin selector; casi toda la interfaz está escrita en español |
| Opacidad de video agrupado | `group-video-layout` | No encontrado |

> La navegación ±1 cuadro, ±1 s, ±5 s y ±15 s sí está implementada (atajos y botones del reproductor).

Atajos que Nexus usa y Tobby no conecta (sin contar tracking ni la navegación por tiempo):

- **General:** Enviar, Cerrar, Acercar, Alejar, Zoom 100 %, Ajustar a la vista.
- **Organizador:** Exportar como contenedor.
- **Línea de tiempo:** Imantar inicio/fin, Alinear inicio/fin.
- **Dibujos:** Traer al frente, Enviar atrás, Agregar pausa, Agrupar (estándar y con padre), Desagrupar, Expandir, Contraer, Guardar como preset, Ir a ajustes de croma.
- **Codificación:** Agregar código, Ver/ocultar códigos vacíos, Agregar etiqueta, Agregar imagen, Mostrar/ocultar vínculos.
- **Visualizaciones:** Agregar a la línea de tiempo, Nueva carpeta, Importar carpeta, Exportar carpeta.

Varias de estas acciones ya existen por menú o botón: lo que falta es el atajo.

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

1. **Atajos que faltan** (unos 38 sin tracking): la mayoría solo conecta acciones que ya existen en menús o botones.
2. **Modos de selección, orden inverso y filtro de texto** en el pad de codificación.
3. **Pistas guiadas, anfitrión de ventanas y selector de idioma.**
4. **Calibración de cancha y tracking** (el bloque grande, en marcha fuera de la app).
