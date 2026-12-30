import type { SettingsControl, SettingsGroup, SettingsMenuItem, SettingsNumberValues, SettingsTab, SettingsUnit } from './element-settings.model';

// Qué se puede ajustar en cada dibujo. El `id` de un control es la ruta de la opción que cambia: está en
// los proyectos guardados y en los favoritos, así que no se toca. Lo que depende del momento (ocultar,
// deshabilitar, menús) es una regla con nombre de element-settings.rules.ts.

// -- Piezas ------------------------------------------------------------------------------------------

type Range = readonly [min: number, max: number];
interface Behavior { hidden?: string; disabled?: string; fill?: string; alias?: string }

const rules = ({ hidden, disabled, fill, alias }: Behavior): Partial<SettingsControl> => ({
  ...(hidden && { isHidden: { rule: hidden } }),
  ...(disabled && { isDisabled: { rule: disabled } }),
  ...(fill && { fillValues: { rule: fill } }),
  ...(alias && { alias: { rule: alias } }),
});

/** Un número entre dos límites. Los decimales que se ven son los del paso. */
function numbers([min, max]: Range, step: number, unit: SettingsUnit = 'NoUnit', value?: number): SettingsNumberValues {
  return { unit, min, max, step, decimals: String(step).split('.')[1]?.length ?? 0, ...(value !== undefined && { value }) };
}

export function slider(id: string, label: string, range: Range, step = 0.001, { unit, value, ...behavior }: Behavior & { unit?: SettingsUnit; value?: number } = {}): SettingsControl {
  return { id, label, type: 'Slider', values: numbers(range, step, unit, value), ...rules(behavior) };
}

export function pair(id: string, label: string, x: SettingsNumberValues, y: SettingsNumberValues, behavior: Behavior = {}): SettingsControl {
  return { id, label, type: 'Positional', values: { x, y }, ...rules(behavior) };
}

export const color = (id: string, label: string, value = '#ffffff', behavior: Behavior = {}): SettingsControl => ({ id, label, type: 'Color', values: { color: value }, ...rules(behavior) });
const opaqueColor = (id: string, label: string, value: string): SettingsControl => ({ id, label, type: 'Color', values: { color: value, disableAlpha: true } });
const check = (id: string, label: string, checked = false, behavior: Behavior = {}): SettingsControl => ({ id, label, type: 'Checkbox', values: { checked }, ...rules(behavior) });

/** Lista de opciones; la primera es la de fábrica. */
export function choice(id: string, label: string, options: Readonly<Record<string, string>>, behavior: Behavior = {}): SettingsControl {
  const list = Object.entries(options).map(([value, text]) => ({ id: value, label: text }));
  return { id, label, type: 'Dropdown', values: { selected: list[0]?.id ?? '', options: list }, ...rules(behavior) };
}

const imageFile = (id: string, label: string): SettingsControl => ({ id, label, type: 'Path', values: { path: '' } });

const Separator: SettingsMenuItem = { separator: true };
const entries = (items: Readonly<Record<string, string>>): SettingsMenuItem[] => Object.entries(items).map(([id, label]) => ({ id, label }));

function group(id: string, label: string, components: SettingsControl[], more: Partial<SettingsGroup> = {}): SettingsGroup {
  return { id, label, type: 'Group', components, ...more };
}

/** Sección con casilla: apagarla deshabilita lo de adentro. */
const optional = (id: string, label: string, components: SettingsControl[], more: Partial<SettingsGroup> = {}) =>
  group(id, label, components, { showCheckbox: true, checked: true, ...more });

/** Lo propio de un dibujo. Su casilla lo muestra o lo esconde. */
const look = (label: string, ...components: SettingsControl[]) =>
  optional('isVisible', label, components, { fillValues: { rule: 'fillValuesComponentGroupBox' } });

// -- Lo que comparten los dibujos ----------------------------------------------------------------------

const FullTurn: Range = [-180, 180];
const Percent: Range = [1, 500];
const degrees = () => numbers(FullTurn, 1, 'Degree', 0);
const place = (value = 0) => numbers([-1, 2], 0.01, 'NoUnit', value);

const Transform: readonly SettingsControl[] = [
  pair('position', 'Posición', place(), place()),
  slider('rotation.z', 'Giro', FullTurn, 1, { unit: 'Degree', value: 0, alias: 'rotation.z:alias' }),
  slider('scaleAll', 'Tamaño', Percent, 1, { unit: 'Percentage', value: 1 }),
  slider('scale.x', 'Ancho', Percent, 1, { unit: 'Percentage' }),
  slider('scale.y', 'Alto', Percent, 1, { unit: 'Percentage' }),
  slider('position.z', 'Altura sobre el césped (3D)', [-0.5, 0.5], 0.01, { value: 0 }),
  pair('rotation', 'Inclinación (3D)', degrees(), degrees(), { alias: 'rotation:alias' }),
  slider('scale.z', 'Profundidad (3D)', Percent, 1, { unit: 'Percentage' }),
];

const Anchors: readonly SettingsControl[] = [
  pair('anchorPointVisualization', 'Punto del dibujo', place(), place()),
  pair('anchorPointTracking', 'Punto del jugador', numbers([-1, 1], 0.01, 'NoUnit', 0), numbers([-2, 1], 0.01, 'NoUnit', 0), { disabled: 'anchorPointTracking:isDisabled' }),
];

/** Encabezado de los grupos: qué clase de grupo es y cómo cambiarla. */
const groupKind = (label: string, backgroundColor: string, canChange: boolean) => group('group-type', label, [], {
  backgroundColor,
  hint: 'group',
  hideMenu: !canChange,
  isHidden: { rule: 'isGroupHeaderHidden' },
  fillMenu: { rule: 'fillMenuGroup' },
  onClickMenu: { rule: 'onClickMenuGroup' },
  menu: entries({ 'group-as-linked': 'Enlazar sus dibujos (Grupo Enlazado)', 'group-as-standard': 'Soltar sus dibujos (Grupo Estándar)' }),
});

function edit(header: SettingsGroup, locked = false): SettingsTab {
  // Un grupo estándar no se mueve entero: se mueven sus dibujos.
  const fixed: Partial<SettingsGroup> = locked ? { showCheckbox: false, disabled: true } : {};
  return {
    type: 'Edit',
    label: 'Editar',
    groups: [
      header,
      group('transform', 'Posición y tamaño', [...Transform], {
        menu: [Separator, ...entries({ 'toggle-lock': 'Bloquear en Canvas' })],
        fillMenu: { rule: 'fillMenuTransform' },
        onClickMenu: { rule: 'onClickMenuTransform' },
        ...fixed,
      }),
      group('anchor-points', 'Puntos de anclaje', [...Anchors], fixed),
    ],
  };
}

const OnField = group('is3d', 'Pegado a la cancha (3D)', [], {
  showCheckbox: true, checked: false, button: 'field', hint: 'field',
  fillMenu: { rule: 'fillMenuIs3d' }, isDisabled: { rule: 'isDisabledIs3d' }, isHidden: { rule: 'isHiddenIs3d' },
});

const FollowPlayers = group('isTracking', 'Seguir jugadores', [{
  id: 'trackIds',
  label: 'Elegir jugador…',
  type: 'List',
  values: { values: [] },
  menu: [...entries({ 'remove-track': 'Quitar jugador' }), Separator, ...entries({ 'rename-track': 'Cambiar nombre del jugador' })],
  onClickMenu: { rule: 'onClickMenuTrack' },
  isHidden: { rule: 'isHiddenTrack' },
}], {
  showCheckbox: true, checked: false, button: 'players',
  menu: [Separator, ...entries({ 'remove-tracks': 'Quitar todos los jugadores' })],
  fillMenu: { rule: 'fillMenuIsTracking' }, onClickMenu: { rule: 'onClickMenuIsTracking' },
  isHidden: { rule: 'isHiddenIsTracking' }, isDisabled: { rule: 'isDisabledIsTracking' },
});

const BehindPlayers = group('isChromaKey', 'Detrás de los jugadores (croma)', [], {
  showCheckbox: true, checked: false, button: 'chroma',
  fillMenu: { rule: 'fillMenuIsChromaKey' }, isDisabled: { rule: 'isDisabledIsChromaKey' },
});

const animations = (id: string, list: string, label: string, add: string) => group(id, label, [{
  id: list, label: add, type: 'List', values: { values: [] }, menu: entries({ 'remove-transition': 'Quitar' }), onClickMenu: { rule: 'onClickMenuTransition' },
}], { showCheckbox: true });

const Entrance = animations('hasTransitionIn', 'transitionsIn', 'Al entrar', 'Añadir entrada…');
const Exit = animations('hasTransitionOut', 'transitionsOut', 'Al salir', 'Añadir salida…');
const Meanwhile = animations('hasTransitionLoop', 'transitionsLoop', 'Mientras se ve', 'Añadir animación…');

const components = (...groups: SettingsGroup[]): SettingsTab => ({ type: 'Components', label: 'Componentes', groups });
const tracking = (...groups: SettingsGroup[]): SettingsTab => ({ type: 'Tracking', label: 'Tracking', groups });
const effects = (...groups: SettingsGroup[]): SettingsTab => ({ type: 'Effects', label: 'Efectos', groups });

const AllEffects = effects(BehindPlayers, Entrance, Exit, Meanwhile);

interface DrawingTabs {
  /** Tras lo propio del dibujo. */
  sections?: SettingsGroup[];
  /** `null`: no se puede seguir a nadie ni pegar a la cancha. */
  follow?: SettingsGroup[] | null;
  header?: SettingsGroup;
}

/** Las cuatro pestañas de un dibujo. */
function drawing(own: SettingsGroup, { sections = [], follow = [OnField, FollowPlayers], header = groupKind('Grupo Parental', '#773B94', false) }: DrawingTabs = {}): SettingsTab[] {
  return [edit(header), components(own, ...sections), ...(follow ? [tracking(...follow)] : []), AllEffects];
}

// -- Partes de varios dibujos ----------------------------------------------------------------------------

const Camera: readonly SettingsControl[] = [
  slider('camera3d.position.x', 'Cámara: a lo largo', [0, 1]),
  slider('camera3d.position.y', 'Cámara: a lo ancho', [-0.5, 1]),
  slider('camera3d.position.z', 'Cámara: altura', [0.01, 1]),
  slider('camera3d.lookAt.x', 'Apunta a: a lo largo', [0, 1]),
  slider('camera3d.lookAt.y', 'Apunta a: a lo ancho', [-0.5, 1]),
  slider('camera3d.lookAt.z', 'Apunta a: altura', [-1, 1]),
  slider('camera3d.fov', 'Ángulo de visión', [10, 100], 0.1),
];

const Fills = { solid: 'Liso', stripes: 'Rayas' };
const radius = slider('radius', 'Radio', [0.001, 4]);
const fillAngle = slider('fillRotation', 'Giro del relleno', FullTurn, 1, { unit: 'Degree', disabled: 'fillRotation:isDisabled' });
const tip = (disabled?: string) => slider('arrowMultiplier', 'Ancho de la punta', [0, 4], 0.001, { disabled });
const thickness = slider('thicknessMultiplier', 'Grosor', [0, 5], 0.001, { disabled: 'thicknessMultiplier:isDisabled' });
const width = slider('widthMultiplier', 'Ancho', [0, 4]);
const edgeFade = (max: number) => slider('edgeOpacity', 'Difuminar los extremos', [0, max], 0.01, { unit: 'Percentage' });

/** Líneas y polígonos: el trazo y lo que encierra. */
const Stroke: readonly SettingsControl[] = [
  color('color', 'Color de la línea'),
  choice('arrowType', 'Tipo de línea', { static: 'Continua', dashed: 'Discontinua', dynamic: 'Con flechas' }),
  width,
  tip('arrowMultiplier:isDisabled'),
  slider('dashSize', 'Largo de los guiones', [0, 5], 0.001, { disabled: 'dashSize:isDisabled' }),
  edgeFade(50),
  thickness,
  slider('height', 'Altura del arco', [0, 4]),
  slider('heightCenter', 'Punto más alto', [-1, 1], 0.001, { disabled: 'heightCenter:isDisabled' }),
  slider('curvature', 'Curvatura', [-2, 2], 0.001, { disabled: 'curvature:isDisabled' }),
  check('closed', 'Unir el final con el principio'),
  color('fillColor', 'Color del relleno'),
  choice('fillType', 'Relleno', { ...Fills, squared: 'Cuadros' }),
  slider('fillSize', 'Tamaño del relleno', [0.001, 5], 0.001, { disabled: 'fillSize:isDisabled' }),
  fillAngle,
];

/** Rastro y trayecto: el camino de un jugador. */
const Path: readonly SettingsControl[] = [
  color('color', 'Color'),
  width,
  thickness,
  tip('arrowMultiplier:showFuture'),
  edgeFade(100),
  check('isDashed', 'Discontinua'),
  slider('dashSize', 'Largo de los guiones', [0, 5], 0.001, { disabled: 'dashSize:isDashed' }),
];

const amount = (id: string, label: string, disabled?: string) => slider(id, label, [0, 1], 0.01, { disabled });
const size = (min: number, max: number, step: number, value?: number) => numbers([min, max], step, 'NoUnit', value);

const TextMenu: SettingsMenuItem[] = [
  Separator,
  ...entries({
    name: 'Nombre del jugador', speed: 'Velocidad', distance: 'Distancia', 'distance-covered': 'Distancia recorrida',
    timer: 'Cronómetro', countdown: 'Cuenta atrás',
  }),
  Separator,
  ...entries({
    'track-name': 'Nombre de…', 'track-speed': 'Velocidad de…', 'track-distance': 'Distancia entre…', 'track-distance-covered': 'Distancia recorrida de…',
  }),
  Separator,
  ...entries({
    'home-width': 'Ancho del equipo local', 'home-length': 'Largo del equipo local', 'away-width': 'Ancho del equipo visitante', 'away-length': 'Largo del equipo visitante',
  }),
  Separator,
  ...entries({ title: 'Título del clip', notes: 'Notas del clip', tags: 'Etiquetas del clip' }),
];

const TeamOrder = choice('team', 'Equipos', { home: 'Local y visitante', away: 'Visitante y local' });

// -- Cada dibujo -------------------------------------------------------------------------------------------

/** Panel de cada tipo (ver `layoutKey`). */
export const SettingsPanels: Readonly<Record<string, readonly SettingsTab[]>> = {
  Group: drawing(look('Grupo', slider('opacity', 'Opacidad', [0, 1])), { header: groupKind('Grupo Enlazado', '#009191', true) }),
  StandardGroup: [edit(groupKind('Grupo Estándar', '#009191', true), true), components(), tracking(FollowPlayers)],

  Slide: [components(group('slide', 'Diapositiva', [{ ...opaqueColor('color', 'Fondo', '#000000'), hideMenu: true }], { hideMenu: true }))],
  TacticalBoard: [
    components(
      group('field', 'Cancha', [
        opaqueColor('backgroundColor', 'Alrededor de la cancha', '#000000'),
        color('fieldColor', 'Césped', '#00ff00'),
        color('fieldLineColor', 'Líneas'),
        slider('fieldPadding', 'Margen', [0, 0.1]),
      ], { hideMenu: true }),
      look('Cámara 3D', ...Camera),
    ),
    effects(Entrance, Exit),
  ],

  ShapePlanar: drawing(look('Forma',
    choice('shapeType', 'Figura', { rectangle: 'Rectángulo', triangle: 'Triángulo', hexagon: 'Hexágono', circle: 'Círculo' }),
    color('color', 'Color', '#000000'),
    slider('fade', 'Degradado', [0, 1], 0.001, { hidden: 'fade:isHidden' }),
    {
      ...pair('size', 'Tamaño', size(0.001, 1, 0.001, 0.1), size(0.001, 1, 0.001, 0.1)),
      menu: [Separator, ...entries({ 'fit-to-full': 'Llenar el video', 'fit-to-width': 'Ajustar al ancho del video', 'fit-to-height': 'Ajustar al alto del video' })],
      onClickMenu: { rule: 'onClickMenuSize' },
    },
    slider('borderRadius', 'Redondear esquinas', [0, 0.5]),
    color('strokeColor', 'Color del borde', '#0000ff'),
    slider('strokeWidth', 'Ancho del borde', [0, 1]),
    imageFile('image', 'Imagen'),
    pair('offset', 'Mover la imagen', size(-1, 1, 0.001, 0), size(-1, 1, 0.001, 0)),
    pair('repeat', 'Repetir la imagen', size(-2, 2, 0.001, 0), size(-2, 2, 0.001, 0)),
  )),
  Sprite: drawing(look('Imagen',
    imageFile('sprite', 'Imagen'),
    color('color', 'Color'),
    slider('sizeAll', 'Tamaño', Percent, 1, { unit: 'Percentage', value: 0.2 }),
  )),
  Shape3d: drawing(look('Forma 3D',
    choice('type', 'Figura', { cube: 'Cubo' }),
    color('color', 'Color'),
    { ...pair('size', 'Tamaño', size(0.01, 2, 0.01), size(0.01, 2, 0.01)), values: { x: size(0.01, 2, 0.01), y: size(0.01, 2, 0.01), z: size(0.01, 2, 0.01) } },
  )),

  Ring: drawing(look('Anillo',
    color('color', 'Color'),
    radius,
    slider('width', 'Ancho', [0.001, 5]),
    slider('height', 'Grosor', [0, 3]),
    slider('segments', 'Partes', [0, 10], 1),
    slider('gap', 'Hueco entre partes', [0, 2]),
  )),
  Radar: drawing(look('Radar', color('color', 'Color'), radius)),
  Circle: drawing(look('Círculo',
    pair('radius', 'Radio', size(0.01, 1, 0.001, 0.1), size(0.01, 1, 0.001, 0.1)),
    color('fillColor', 'Color del relleno'),
    choice('fillType', 'Relleno', Fills),
    slider('fillSize', 'Tamaño del relleno', [0, 5], 0.001, { disabled: 'fillSize:isDisabled' }),
    fillAngle,
    color('borderColor', 'Color del borde', '#000000'),
    slider('borderWidth', 'Ancho del borde', [0, 4]),
  )),
  Halo: drawing(look('Foco',
    color('haloColor', 'Color de la luz'),
    color('ringColor', 'Color del anillo', '#000000'),
    radius,
    slider('height', 'Altura', [0.001, 4]),
    slider('heightOpacity', 'Intensidad de la luz', [0.01, 1], 0.01),
    slider('fade', 'Difuminado', [0, 3]),
  )),

  Line: drawing(look('Línea', ...Stroke)),
  Polygon: drawing(look('Polígono', ...Stroke)),
  Freehand: drawing(look('Mano Alzada',
    color('color', 'Color'),
    width,
    thickness,
    tip(),
    slider('tOpacity', 'Difuminar por donde empieza', [0, 1], 0.01),
    edgeFade(100),
    check('isDashed', 'Discontinua'),
    slider('dashSize', 'Largo de los guiones', [0, 5], 0.001, { disabled: 'dashSize:isDashed' }),
  )),
  Trace: drawing(look('Rastro', ...Path), { follow: [FollowPlayers] }),
  FutureTrail: drawing(look('Trayecto Futuro', ...Path), { follow: [FollowPlayers] }),

  Magnifier: drawing(look('Lupa',
    slider('zoom', 'Zoom', [0, 1.5], 0.01),
    slider('radius', 'Radio', [0, 1]),
    color('color', 'Color del borde'),
    slider('strokeWidth', 'Ancho del borde', [0.005, 0.1]),
    slider('shadowWidth', 'Sombra', [0, 0.05]),
  )),
  Text: drawing(look('Texto',
    { id: 'text', label: 'Texto', type: 'TextBox', values: { text: 'Texto' }, menu: TextMenu, fillMenu: { rule: 'fillMenuText' }, onClickMenu: { rule: 'onClickMenuText' } },
    color('color', 'Color'),
    slider('fontSize', 'Tamaño', [0.001, 1]),
    choice('fontFamily', 'Letra', { default: 'Default' }, { fill: 'onFillValuesFontFamily' }),
    choice('fontTypeface', 'Estilo', { regular: 'Default' }, { fill: 'onFillValuesFontTypeface' }),
    choice('textAlign', 'Alineación', { left: 'Izquierda', center: 'Centro', right: 'Derecha' }),
    slider('letterSpacing', 'Espacio entre letras', [-0.1, 0.5], 0.01),
    slider('lineHeight', 'Espacio entre líneas', [0.75, 2], 0.01),
    color('outlineColor', 'Color del contorno', '#ff0000'),
    slider('outlineWidth', 'Ancho del contorno', [0, 0.05]),
    slider('outlineBlur', 'Difuminar el contorno', [0, 0.05]),
    slider('outlineOffsetX', 'Contorno: a los lados', [-0.05, 0.05]),
    slider('outlineOffsetY', 'Contorno: arriba y abajo', [-0.05, 0.05]),
    check('fitParentBounds', 'Caber en su grupo'),
    check('orientateToCamera', 'Mirar siempre a la cámara', false, { disabled: 'isDisabled' }),
  ), {
    sections: [group('text-variables', 'Variables', [
      { id: 'text-variables-component', label: 'Variables', type: 'Custom', values: {}, alias: { rule: 'text-variables-component:alias' } },
    ], { hideMenu: true, isHidden: { rule: 'isHiddenTextVariables' } })],
  }),
  Dragger: drawing(look('Arrastre',
    slider('sizeFactor', 'Zona que se mueve', [0.01, 2], 0.01),
    slider('scaleFactor', 'Tamaño al moverse', [0.5, 2], 0.01),
    amount('threshold', 'Recorte del fondo'),
    amount('smoothing', 'Suavizar el recorte'),
    slider('fade', 'Difuminar el borde', [0.01, 1], 0.01),
    amount('sourceOpacity', 'Dejar ver el original'),
  ), { follow: null }),

  TeamSize: drawing(look('Tamaño de Equipo', TeamOrder)),
  Offside: drawing(look('Fuera de Juego', TeamOrder, check('automaticColor', 'Verde o rojo según la jugada'))),
  FieldRadar: drawing(look('Radar de Campo',
    color('lineColor', 'Líneas'),
    color('backgroundColor', 'Césped', '#00ff00'),
    slider('backgroundPadding', 'Margen', [0, 0.1]),
    choice('visibility3dAnnotations', 'Dibujos pegados a la cancha', { 'video-and-radar': 'En el video y en el radar', 'radar-only': 'Solo en el radar', 'video-only': 'Solo en el video' }),
  ), {
    sections: [
      optional('showPlayers', 'Jugadores', [
        color('teamAColor', 'Equipo local', '#ff0000'),
        color('teamBColor', 'Equipo visitante', '#0000ff'),
        color('teamCColor', 'Árbitros y otros', '#00ff00'),
        slider('playerRadius', 'Tamaño', [0.001, 0.1]),
        slider('playerHeight', 'Altura', [0, 0.015]),
        check('showNumbers', 'Mostrar números', true),
      ]),
      optional('showBall', 'Balón', [slider('ballRadius', 'Tamaño', [0.001, 0.1]), slider('ballHeight', 'Altura', [0.001, 0.015])], { isDisabled: { rule: 'isShowBallDisabled' } }),
    ],
    follow: [OnField, FollowPlayers, optional('useCamera3d', 'Cámara 3D', [...Camera], { fillValues: { rule: 'fillValuesComponentGroupBox' } })],
  }),
  Surface: drawing(look('Superficie',
    choice('surfaceIndex', 'Superficie', {}, { fill: 'fillSurfaceIndexValues', hidden: 'isSurfaceSelectorHidden' }),
    amount('surfaceOpacity', 'Opacidad'),
    check('threeColors', 'Usar tres colores', true),
    color('startColor', 'Color de los valores bajos', '#ff0000'),
    amount('startOpacity', 'Opacidad de los bajos'),
    color('middleColor', 'Color de los intermedios', '#ffffff', { disabled: 'middleColor:isDisabled' }),
    amount('middleOpacity', 'Opacidad de los intermedios', 'middleOpacity:isDisabled'),
    color('endColor', 'Color de los valores altos', '#0000ff'),
    amount('endOpacity', 'Opacidad de los altos'),
    amount('center', 'Dónde cambia el color'),
    amount('gradient', 'Suavidad del cambio'),
    slider('neutralZoneWidth', 'Ancho de la zona intermedia', [0, 0.5], 0.01, { disabled: 'neutralZoneWidth:isDisabled' }),
    amount('limitLow', 'Valor más bajo'),
    amount('limitHigh', 'Valor más alto'),
  ), { follow: null }),
};
