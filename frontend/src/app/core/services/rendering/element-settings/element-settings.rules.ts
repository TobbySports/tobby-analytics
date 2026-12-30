import { AnnotationType } from '../../../models/rendering/annotation-type.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../../database/annotation-database';
import { fontFamilyOptions, fontTypefaceOptions } from '../text/system-fonts';
import type { SettingsMenuItem } from './element-settings.model';

// Comportamiento de cada control del panel (settings-panel.ts): cuándo se oculta o
// deshabilita, qué opciones ofrece, qué menú muestra y qué hace cada elemento del menú.

/** Lo que una regla necesita saber del dibujo y de la secuencia. */
export interface SettingsContext {
  /** El dibujo del control (en un grupo, el componente al que pertenece). */
  item: AnnotationDocument;
  /** Todos los dibujos de la secuencia. */
  items: readonly AnnotationDocument[];
  /** Hay cancha calibrada (perspectiva 3D). */
  hasCalibration: boolean;
  /** Hay datos de seguimiento de jugadores. */
  hasTracking: boolean;
  /** Hay datos de la pelota. */
  hasBall: boolean;
  /** Ancho / alto del video. */
  aspect: number;
  /** Superficies del video (para elegir cuál dibuja una «Superficie»). */
  surfaces?: readonly { id: string; name: string }[];
  /** Jugadores del video, para poner sus datos en un texto. */
  tracks?: readonly { id: string; label: string }[];
  /** Ancho / largo de la cancha calibrada. */
  fieldRatio?: number;
  /** Ajustes ★ de un dibujo (los de su visualización si los comparte, como la referencia). */
  favorites?: (item: AnnotationDocument) => readonly string[];
}

/** Lo que pide hacer un elemento de menú (el panel lo aplica con un paso de deshacer). */
export type SettingsAction =
  | { kind: 'set'; path: string; value: unknown }
  | { kind: 'convert-group'; to: AnnotationType }
  | { kind: 'remove-item'; index: number };

/** Descendientes de un dibujo (sin él). */
export function descendants(items: readonly AnnotationDocument[], id: string): AnnotationDocument[] {
  const result: AnnotationDocument[] = [];
  const visit = (parentId: string) => {
    for (const item of items) {
      if (item.parentId === parentId && !result.includes(item)) {
        result.push(item);
        visit(item._id);
      }
    }
  };
  visit(id);
  return result;
}

const parentOf = (ctx: SettingsContext, item = ctx.item) => (item.parentId ? (ctx.items.find((v) => v._id === item.parentId) ?? null) : null);
const options = (ctx: SettingsContext): Record<string, any> => ctx.item.options ?? {};
const checked = (value: { checked?: boolean } | undefined) => !!value?.checked;
const trackCount = (item: AnnotationDocument) => ((item.options?.['trackIds']?.values as unknown[] | undefined) ?? []).length;

type Predicate = (ctx: SettingsContext) => boolean;

/** Ocultar (`isHidden`) y deshabilitar (`isDisabled`). */
const Predicates: Readonly<Record<string, Predicate>> = {
  // Puntos de anclaje al jugador: sólo con tracking (los grupos estándar los deshabilita su sección).
  'anchorPointTracking:isDisabled': (ctx) => ctx.item.type === AnnotationType.Video && !checked(options(ctx)['isTracking']),
  'arrowMultiplier:isDisabled': (ctx) => options(ctx)['arrowType']?.selected === 'dynamic',
  // Como la referencia: compara el objeto con «no», así que en los rastros nunca se deshabilita.
  'arrowMultiplier:showFuture': (ctx) => !options(ctx)['showFuture'],
  'dashSize:isDisabled': (ctx) => options(ctx)['arrowType']?.selected !== 'dashed',
  'dashSize:isDashed': (ctx) => !checked(options(ctx)['isDashed']),
  'curvature:isDisabled': (ctx) => !checked(options(ctx)['is3d']) && options(ctx)['height']?.value === 0,
  'heightCenter:isDisabled': (ctx) => options(ctx)['height']?.value === 0 || !checked(options(ctx)['is3d']),
  'thicknessMultiplier:isDisabled': (ctx) => !checked(options(ctx)['is3d']),
  'fade:isHidden': (ctx) => !checked(options(ctx)['isGradient']),
  'fillSize:isDisabled': (ctx) => options(ctx)['fillType']?.selected === 'solid',
  'fillRotation:isDisabled': (ctx) => options(ctx)['fillType']?.selected === 'solid',
  'middleColor:isDisabled': (ctx) => !checked(options(ctx)['threeColors']),
  'middleOpacity:isDisabled': (ctx) => !checked(options(ctx)['threeColors']),
  'neutralZoneWidth:isDisabled': (ctx) => !checked(options(ctx)['threeColors']),
  // Orientar el texto a la cámara: sólo en 3D.
  isDisabled: (ctx) => !checked(options(ctx)['is3d']),
  // Encabezado «Grupo Parental»: sólo si tiene componentes.
  isGroupHeaderHidden: (ctx) => descendants(ctx.items, ctx.item._id).length === 0,
  isDisabledIs3d: (ctx) => {
    // Si cuelga de un dibujo, el antepasado maneja el 3D.
    if (parentOf(ctx)?.type === AnnotationType.Video) return true;
    if (!ctx.hasCalibration) return true;
    return checked(options(ctx)['is3dLocked']) && checked(options(ctx)['is3d']);
  },
  isHiddenIs3d: (ctx) => checked(options(ctx)['is3dLocked']) && !checked(options(ctx)['is3d']),
  isDisabledIsChromaKey: (ctx) => parentOf(ctx)?.type === AnnotationType.Video,
  isDisabledIsTracking: (ctx) => {
    if (ctx.item.type === AnnotationType.Group) return descendants(ctx.items, ctx.item._id).some((v) => trackCount(v) > 0);
    let ancestor = parentOf(ctx);
    while (ancestor) {
      if (ancestor.type === AnnotationType.Video || trackCount(ancestor) > 0) return true;
      ancestor = parentOf(ctx, ancestor);
    }
    if (!ctx.hasTracking) return true;
    return checked(options(ctx)['isTrackingLocked']) && checked(options(ctx)['isTracking']);
  },
  isHiddenIsTracking: (ctx) => checked(options(ctx)['isTrackingLocked']) && !checked(options(ctx)['isTracking']),
  isHiddenTrack: (ctx) => {
    if (ctx.item.type === AnnotationType.Group) return descendants(ctx.items, ctx.item._id).some((v) => trackCount(v) > 0);
    const parent = parentOf(ctx);
    if (!parent) return false;
    return parent.type === AnnotationType.Video || trackCount(parent) > 0;
  },
  // Sección «Variables»: sólo si el texto tiene algo entre signos de porcentaje.
  isHiddenTextVariables: (ctx) => !/%[^%]+%/.test(String(options(ctx)['text']?.text ?? '')),
  isShowBallDisabled: (ctx) => !ctx.hasBall,
  // Superficies: sólo con más de una (Tobby todavía no las tiene).
  // Como la referencia: sólo se elige si el video tiene más de una superficie.
  isSurfaceSelectorHidden: (ctx) => (ctx.surfaces?.length ?? 0) < 2,
};

export function evaluatePredicate(rule: string | undefined, ctx: SettingsContext): boolean {
  if (!rule) return false;
  const predicate = Predicates[rule];
  if (!predicate) throw new Error(`Regla sin implementar: ${rule}`);
  return predicate(ctx);
}

/** Regla implementada (para las pruebas: ninguna del panel puede faltar). */
export function hasRule(rule: string): boolean {
  return rule in Predicates || rule in ValueFillers || rule in MenuFillers || rule in MenuClicks || rule in Aliases;
}

// -- Completar valores ------------------------------------------------------------

type ValueFiller = (values: any, ctx: SettingsContext) => any;

const ValueFillers: Readonly<Record<string, ValueFiller>> = {
  // Color del encabezado de la sección: violeta si tiene componentes, verde si no.
  fillValuesComponentGroupBox: (values, ctx) => (values?.backgroundColor ? values : { ...values, backgroundColor: descendants(ctx.items, ctx.item._id).length > 0 ? '#773B94' : '#00AA6C' }),
  onFillValuesFontFamily: (values) => ({ ...values, options: fontFamilyOptions() }),
  onFillValuesFontTypeface: (values, ctx) => ({ ...values, options: fontTypefaceOptions(String(options(ctx)['fontFamily']?.selected ?? 'default')) }),
  fillSurfaceIndexValues: (values, ctx) => ({ ...values, options: (ctx.surfaces ?? []).map((surface, index) => ({ id: String(index), label: surface.name || `Superficie ${index + 1}` })) }),
};

export function fillValues(rule: string | undefined, values: any, ctx: SettingsContext): any {
  if (!rule) return values;
  const filler = ValueFillers[rule];
  if (!filler) throw new Error(`Regla sin implementar: ${rule}`);
  return filler(values, ctx);
}

// -- Alias (ruta real de un control) ------------------------------------------------

const Aliases: Readonly<Record<string, (ctx: SettingsContext) => string>> = {
  'rotation.z:alias': (ctx) => (ctx.item.type !== AnnotationType.Video ? 'rotation.z' : checked(options(ctx)['is3d']) ? 'rotation3d.z' : 'rotation2d.z'),
  'rotation:alias': (ctx) => (ctx.item.type !== AnnotationType.Video ? 'rotation2d' : checked(options(ctx)['is3d']) ? 'rotation3d' : 'rotation2d'),
  'text-variables-component:alias': () => 'text',
};

export function resolveAlias(rule: string | undefined, id: string, ctx: SettingsContext): string {
  if (!rule) return id;
  const alias = Aliases[rule];
  if (!alias) throw new Error(`Regla sin implementar: ${rule}`);
  return alias(ctx);
}

// -- Menús ----------------------------------------------------------------------------

/** Estado extra para completar un menú: si la sección está deshabilitada. */
export interface MenuState {
  disabled: boolean;
}

type MenuFiller = (menu: SettingsMenuItem[], ctx: SettingsContext, state: MenuState) => SettingsMenuItem[];

const hideAllWhenDisabled: MenuFiller = (menu, _ctx, state) => menu.map((v) => ({ ...v, hide: state.disabled }));

const MenuFillers: Readonly<Record<string, MenuFiller>> = {
  fillMenuGroup: (menu, ctx) => {
    const children = ctx.items.filter((v) => v.parentId === ctx.item._id);
    return menu.map((v) => {
      if (v.id === 'group-as-linked') return { ...v, hide: ctx.item.type !== AnnotationType.Group || children.some((c) => c.type === AnnotationType.Group) };
      if (v.id === 'group-as-standard') return { ...v, hide: ctx.item.type !== AnnotationType.Video };
      return v;
    });
  },
  fillMenuIs3d: hideAllWhenDisabled,
  fillMenuIsChromaKey: hideAllWhenDisabled,
  fillMenuIsTracking: (menu, ctx, state) => {
    if (ctx.item.type !== AnnotationType.Video) return menu;
    const detached = checked(options(ctx)['detachTrackPosition']);
    const parent = parentOf(ctx);
    const next = [...menu];
    if (!next.some((v) => v.id === 'detach-track-position')) {
      const at = Math.max(0, next.findIndex((v) => v.id === 'remove-tracks'));
      next.splice(at, 0, { id: 'detach-track-position', label: 'Desvincular Posición de Jugador', checked: detached }, { separator: true });
    }
    return next.map((v) => {
      if (v.id === 'detach-track-position') return { ...v, checked: detached, hide: !!parent && parent.type !== AnnotationType.Group };
      return { ...v, hide: state.disabled };
    });
  },
  fillMenuTransform: (menu, ctx) => {
    if (ctx.item.type !== AnnotationType.Video) return menu;
    const locked = checked(options(ctx)['isLocked']);
    return menu.map((v) => (v.id === 'toggle-lock' ? { ...v, label: locked ? 'Desbloquear en Canvas' : 'Bloquear en Canvas', checked: locked } : v));
  },
  // Sin datos de seguimiento no hay jugadores para elegir ni medidas de equipo.
  fillMenuText: (menu, ctx) => {
    const tracks = ctx.tracks ?? [];
    const teamDimensions = ['home-length', 'home-width', 'away-length', 'away-width'];
    return menu.map((v) => {
      if (v.id && teamDimensions.includes(v.id)) return { ...v, hide: !(ctx.hasTracking && ctx.hasCalibration) };
      if (v.id && ['track-name', 'track-speed', 'track-distance-covered'].includes(v.id)) {
        return { ...v, hide: tracks.length === 0, children: tracks.map((t) => ({ id: `${v.id}.${t.id}`, label: t.label })) };
      }
      if (v.id === 'track-distance') {
        return { ...v, hide: tracks.length === 0, children: tracks.map((t) => ({ id: `${v.id}.${t.id}`, label: t.label, children: tracks.filter((o) => o.id !== t.id).map((o) => ({ id: `${v.id}.${t.id}.${o.id}`, label: o.label })) })) };
      }
      return v;
    });
  },
};

export function fillMenu(rule: string | undefined, menu: SettingsMenuItem[], ctx: SettingsContext, state: MenuState): SettingsMenuItem[] {
  if (!rule) return menu;
  const filler = MenuFillers[rule];
  if (!filler) throw new Error(`Regla sin implementar: ${rule}`);
  return filler(menu, ctx, state);
}

/** Variables que agrega el menú del texto (al final, como la referencia). */
export const TextVariableInserts: Readonly<Record<string, string>> = {
  name: '%name%',
  speed: '%speed.default-kmh.1%',
  distance: '%distance.default-m.0%',
  'distance-covered': '%distance-covered.default-m.0%',
  timer: '%timer%',
  countdown: '%countdown%',
  'home-width': '%dimension.m.width.home.0%',
  'home-length': '%dimension.m.length.home.0%',
  'away-width': '%dimension.m.width.away.0%',
  'away-length': '%dimension.m.length.away.0%',
  title: '%title%',
  notes: '%notes%',
  tags: '%tags%',
};

function trackVariable(id: string): string | null {
  const tracks = [...id.matchAll(/track-([0-9]+)/g)].map((m) => m[1]);
  if (id.startsWith('track-name.')) return `%name.track-${tracks[0]}%`;
  if (id.startsWith('track-speed.')) return `%speed.default-kmh.track-${tracks[0]}.1%`;
  if (id.startsWith('track-distance-covered.')) return `%distance-covered.default-m.track-${tracks[0]}.0%`;
  if (id.startsWith('track-distance.')) return `%distance.default-m.track-${tracks[0]}.track-${tracks[1]}.0%`;
  return null;
}

/** Qué hace un elemento de menú: `null` si no le corresponde a la regla (lo atiende el menú común). */
type MenuClick = (id: string, ctx: SettingsContext, current: any, index?: number) => SettingsAction | null;

const MenuClicks: Readonly<Record<string, MenuClick>> = {
  onClickMenuGroup: (id) => {
    if (id === 'group-as-linked') return { kind: 'convert-group', to: AnnotationType.Video };
    if (id === 'group-as-standard') return { kind: 'convert-group', to: AnnotationType.Group };
    return null;
  },
  onClickMenuTransform: (id, ctx) => (id === 'toggle-lock' ? { kind: 'set', path: 'isLocked', value: { checked: !checked(options(ctx)['isLocked']) } } : null),
  onClickMenuIsTracking: (id, ctx) => {
    if (id === 'detach-track-position') return { kind: 'set', path: 'detachTrackPosition', value: { checked: !checked(options(ctx)['detachTrackPosition']) } };
    if (id === 'remove-tracks') return { kind: 'set', path: 'trackIds', value: { values: [] } };
    return null;
  },
  onClickMenuTrack: (id, _ctx, _current, index) => (id === 'remove-track' && index !== undefined ? { kind: 'remove-item', index } : null),
  onClickMenuTransition: (id, _ctx, _current, index) => (id === 'remove-transition' && index !== undefined ? { kind: 'remove-item', index } : null),
  onClickMenuText: (id, _ctx, current) => {
    const variable = TextVariableInserts[id] ?? (id.includes('track-') ? trackVariable(id) : null);
    if (!variable) return null;
    return { kind: 'set', path: 'text', value: { ...(current ?? {}), text: `${current?.text ?? ''}${variable}` } };
  },
  onClickMenuSize: (id, ctx, current) => {
    const o = options(ctx);
    const imageAspect = (o['imageSize']?.x?.value ?? 1) / (o['imageSize']?.y?.value || 1);
    // En 2D el video mide «aspecto × 1»; en 3D, la cancha: su largo es 1.
    const onField = ctx.hasCalibration && checked(o['is3d']);
    const fullWidth = onField ? 1 : ctx.aspect;
    const fullHeight = onField ? (ctx.fieldRatio ?? 68 / 105) : 1;
    let width = current?.x?.value ?? 0.1;
    let height = current?.y?.value ?? 0.1;
    switch (id) {
      case 'fit-to-full':
        width = fullWidth;
        height = fullHeight;
        break;
      case 'fit-to-width':
        width = fullWidth;
        height = width / imageAspect;
        break;
      case 'fit-to-height':
        height = fullHeight;
        width = height * imageAspect;
        break;
      default:
        return null;
    }
    return { kind: 'set', path: 'size', value: { ...(current ?? {}), x: { value: width }, y: { value: height } } };
  },
};

export function menuClick(rule: string | undefined, id: string, ctx: SettingsContext, current: unknown, index?: number): SettingsAction | null {
  if (!rule) return null;
  const click = MenuClicks[rule];
  if (!click) throw new Error(`Regla sin implementar: ${rule}`);
  return click(id, ctx, current, index);
}

/** Tipos de la referencia que usan cada definición del panel. */
export function layoutKey(item: Pick<AnnotationDocument, 'innerType' | 'type'>): string | null {
  // Grupo estándar (agrupación simple): su propio panel.
  if (item.type === AnnotationType.Group) return 'StandardGroup';
  switch (item.innerType) {
    case VideoComponentType.Group:
      return 'Group';
    // Diapositiva e imagen importada (la referencia oculta las pestañas de la secuencia sin imagen;
    // Tobby no las pone en este panel, así que queda sólo «Componentes»).
    case VideoComponentType.Slide:
      return 'Slide';
    case VideoComponentType.TacticalBoard:
      return 'TacticalBoard';
    case VideoComponentType.ShapePlanar:
      return 'ShapePlanar';
    case VideoComponentType.Shape3d:
      return 'Shape3d';
    case VideoComponentType.Ring:
      return 'Ring';
    case VideoComponentType.Radar:
      return 'Radar';
    case VideoComponentType.Circle:
      return 'Circle';
    case VideoComponentType.Halo:
      return 'Halo';
    case VideoComponentType.Polygon:
      return 'Polygon';
    case VideoComponentType.Line:
      return 'Line';
    case VideoComponentType.Freehand:
      return 'Freehand';
    case VideoComponentType.Trace:
      return 'Trace';
    case VideoComponentType.FutureTrail:
      return 'FutureTrail';
    case VideoComponentType.Magnifier:
      return 'Magnifier';
    case VideoComponentType.Text:
      return 'Text';
    case VideoComponentType.Dragger:
      return 'Dragger';
    case VideoComponentType.TeamSize:
      return 'TeamSize';
    case VideoComponentType.Offside:
      return 'Offside';
    case VideoComponentType.FieldRadar:
      return 'FieldRadar';
    case VideoComponentType.Surface:
      return 'Surface';
    case VideoComponentType.Sprite:
      return 'Sprite';
    default:
      return null;
  }
}
