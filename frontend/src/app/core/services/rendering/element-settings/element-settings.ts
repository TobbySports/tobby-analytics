import { AnnotationType } from '../../../models/rendering/annotation-type.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../../database/annotation-database';
import { ElementSettingsData } from './element-settings.data';
import { getAt, type SettingsControl, type SettingsGroup, type SettingsTab, type SettingsTabType } from './element-settings.model';
import { descendants, evaluatePredicate, fillValues, layoutKey, resolveAlias, type SettingsContext } from './element-settings.rules';
import { SpriteLayout } from './sprite-layout';

// Arma el panel «Configuración de Elemento» de un dibujo como la referencia
// (annotation-options + layouts.utils + group-box-form): pestañas ★ y Todo
// delante de las del tipo; con componentes, la pestaña Componentes muestra
// las secciones de cada uno; cada control sabe de qué dibujo es, qué ruta
// edita, si se ve, si está habilitado y si es favorito.

/** Un control listo para mostrar. */
export interface BuiltControl {
  def: SettingsControl;
  /** Único en el panel (dibujo + control). */
  key: string;
  /** Dibujo al que pertenece. */
  dataId: string;
  /** Ruta real en las opciones (con el alias resuelto: rotación 2D o 3D). */
  path: string;
  /** Definición de valores (rango, unidad, opciones) completada por su regla. */
  values: any;
  hidden: boolean;
  disabled: boolean;
  favorite: boolean;
}

export interface BuiltGroup {
  def: SettingsGroup;
  key: string;
  dataId: string;
  label: string;
  /** Nombre del componente cuando la sección es de un hijo (en la pestaña Componentes). */
  componentName: string | null;
  hidden: boolean;
  /** La sección entera está deshabilitada (su regla). */
  disabled: boolean;
  /** Estado del check del encabezado (`undefined` si no tiene). */
  checked: boolean | undefined;
  backgroundColor: string | undefined;
  controls: BuiltControl[];
}

export interface BuiltTab {
  type: SettingsTabType;
  label: string;
  groups: BuiltGroup[];
}

/** Lo que el panel sabe de la secuencia (además de los dibujos). */
export type SettingsEnvironment = Omit<SettingsContext, 'item' | 'items'>;

/** Definición del panel de un tipo (copia, para poder completarla). */
export function settingsLayout(item: Pick<AnnotationDocument, 'innerType' | 'type'>): SettingsTab[] | null {
  const key = layoutKey(item);
  if (!key) return null;
  const layout = key === 'Sprite' ? SpriteLayout : ElementSettingsData[key];
  return layout ? structuredClone(layout) as SettingsTab[] : null;
}

/** El dibujo y todo lo que cuelga de él, en el orden de la secuencia (como la referencia). */
export function settingsHierarchy(items: readonly AnnotationDocument[], item: AnnotationDocument): AnnotationDocument[] {
  const below = new Set(descendants(items, item._id).map((v) => v._id));
  return [item, ...items.filter((v) => below.has(v._id))];
}

/** Ids marcados como favoritos de un dibujo. */
export function favoriteIds(item: AnnotationDocument): readonly string[] {
  return item.favoriteOptionIds ?? [];
}

/**
 * Las pestañas del panel para `item`: ★ (favoritos), Todo, y las del tipo.
 * Con componentes, la pestaña Componentes lleva las secciones de cada uno
 * (las del propio dibujo primero).
 */
export function buildSettingsTabs(item: AnnotationDocument, items: readonly AnnotationDocument[], env: SettingsEnvironment, includeMemberEffects = false): BuiltTab[] {
  const layout = settingsLayout(item);
  if (!layout) return [];
  const hierarchy = settingsHierarchy(items, item);
  // Los grupos estándar no tienen animaciones propias. Abrir Efectos debe
  // editar las listas reales de sus piezas sin cambiar la selección del lienzo.
  const members = hierarchy.filter(child => child !== item && !isStandardGroup(child));
  const memberLayouts = new Map(members.map(child => [child, settingsLayout(child) ?? []]));
  const effects = includeMemberEffects ? members.flatMap(data =>
    (memberLayouts.get(data)?.find(t => t.type === 'Effects')?.groups ?? []).map(group => ({ group, data }))
  ) : [];
  if (effects.length && !layout.some(tab => tab.type === 'Effects')) {
    layout.push({ type: 'Effects', label: 'Efectos', groups: [] });
  }
  const tabs: BuiltTab[] = layout.map((tab) => {
    let sources: { group: SettingsGroup; data: AnnotationDocument }[];
    if (tab.type === 'Components' && (hierarchy.length > 1 || isStandardGroup(item))) {
      // Un grupo estándar muestra sólo lo de sus dibujos (no los grupos que contiene).
      const pieces = isStandardGroup(item) ? hierarchy.filter((child) => child.innerType !== VideoComponentType.Group) : hierarchy;
      sources = pieces.flatMap((child) => ((child === item ? layout : memberLayouts.get(child))?.find((t) => t.type === 'Components')?.groups ?? []).map((group) => ({ group, data: child })));
    } else {
      sources = tab.groups.map((group) => ({ group, data: item }));
      if (tab.type === 'Effects') sources.push(...effects);
    }
    return {
      type: tab.type,
      label: tab.label,
      groups: sources.map(({ group, data }) => {
        const built = buildGroup(group, data, { ...env, item: data, items }, data._id !== item._id);
        if (tab.type === 'Effects' && data !== item) {
          const name = data.name || 'Sin nombre';
          built.componentName = data.innerType === VideoComponentType.Group ? 'Grupo · ' + name : name;
        }
        return built;
      }),
    };
  });
  const all = tabs.flatMap((tab) => tab.groups);
  if (!all.some((group) => group.def.components.length > 0)) return tabs;
  const favorites: BuiltTab = {
    type: 'Favorites',
    label: 'Favoritos',
    groups: all.map((group) => ({ ...group, controls: group.controls.filter((control) => control.favorite) })).filter((group) => group.controls.length > 0),
  };
  return [favorites, { type: 'All', label: 'Todo', groups: all }, ...tabs];
}

function buildGroup(group: SettingsGroup, data: AnnotationDocument, ctx: SettingsContext, isChild: boolean): BuiltGroup {
  const options = data.options ?? {};
  const values = fillValues(group.fillValues?.rule, { backgroundColor: group.backgroundColor }, ctx);
  // Sin el dato, las transiciones cuentan como activadas (como el motor).
  const checked = group.showCheckbox ? !!(getAt(options, group.id)?.checked ?? group.checked ?? group.id.startsWith('hasTransition')) : undefined;
  const disabled = !!group.disabled || evaluatePredicate(group.isDisabled?.rule, ctx);
  // Con la sección fija en «activado» (ej. el tracking de Rastro o de Fuera de juego)
  // sólo se bloquea su casilla, como la referencia: lo de adentro se sigue usando.
  // Antes se bloqueaba todo y a un Rastro nunca se le podía elegir el jugador.
  const lockedOn = checked === true && !group.disabled && !data.parentId && !!getAt(options, `${group.id}Locked`)?.checked && (group.id !== 'isTracking' || ctx.hasTracking);
  const controlsDisabled = disabled && !lockedOn;
  const favorites = ctx.favorites?.(data) ?? favoriteIds(data);
  const controls = group.components.map((def) => {
    const path = resolveAlias(def.alias?.rule, def.id, ctx);
    return {
      def,
      key: `${data._id}|${group.id}|${def.id}`,
      dataId: data._id,
      path,
      values: fillValues(def.fillValues?.rule, def.values, ctx),
      hidden: evaluatePredicate(def.isHidden?.rule, ctx),
      // Como la referencia: con el check de la sección apagado, sus controles quedan deshabilitados.
      disabled: controlsDisabled || checked === false || evaluatePredicate(def.isDisabled?.rule, ctx),
      favorite: favorites.includes(def.id) || favorites.includes(path),
    } satisfies BuiltControl;
  });
  return {
    def: group,
    key: `${data._id}|${group.id}`,
    dataId: data._id,
    label: group.label,
    componentName: isChild && data.name && data.name !== group.label ? data.name : null,
    hidden: evaluatePredicate(group.isHidden?.rule, ctx),
    disabled,
    checked,
    backgroundColor: values?.backgroundColor ?? group.backgroundColor,
    controls,
  };
}

// -- Valores ---------------------------------------------------------------------

/** Lo guardado en la ruta de un control (sin la forma: número, color, opción...). */
export function readControl(def: Pick<SettingsControl, 'type' | 'values'>, raw: any): any {
  switch (def.type) {
    case 'Slider':
      return typeof raw === 'number' ? raw : (raw?.value ?? def.values?.value ?? def.values?.min ?? 0);
    case 'Positional':
      return { x: raw?.x?.value ?? def.values?.x?.value ?? 0, y: raw?.y?.value ?? def.values?.y?.value ?? 0 };
    case 'Color':
      return typeof raw === 'string' ? raw : (raw?.color ?? def.values?.color ?? '#ffffff');
    case 'Dropdown':
      return typeof raw === 'string' ? raw : (raw?.selected ?? def.values?.selected ?? '');
    case 'Checkbox':
      return typeof raw === 'boolean' ? raw : !!(raw?.checked ?? def.values?.checked);
    case 'TextBox':
      return typeof raw === 'string' ? raw : (raw?.text ?? '');
    case 'Path':
      return typeof raw === 'string' ? raw : (raw?.path ?? '');
    case 'List':
      return Array.isArray(raw?.values) ? raw.values : [];
    default:
      return raw;
  }
}

/** Escribe un valor con la misma forma que lo guardado (número suelto u objeto `{ value }`, etc.). */
export function writeControl(def: Pick<SettingsControl, 'type'>, raw: any, value: any, primitive = false): any {
  const keep = raw !== null && typeof raw === 'object' ? raw : {};
  const loose = primitive || (raw !== undefined && (raw === null || typeof raw !== 'object'));
  switch (def.type) {
    case 'Slider':
      return loose ? value : { ...keep, value };
    case 'Positional':
      return { ...keep, x: { ...(keep.x ?? {}), value: value.x }, y: { ...(keep.y ?? {}), value: value.y } };
    case 'Color':
      return loose ? value : { ...keep, color: value };
    case 'Dropdown':
      return loose ? value : { ...keep, selected: value };
    case 'Checkbox':
      return loose ? value : { ...keep, checked: value };
    case 'TextBox':
      return loose ? value : { ...keep, text: value };
    case 'Path':
      return loose ? value : { ...keep, path: value };
    case 'List':
      return { ...keep, values: value };
    default:
      return value;
  }
}

/** Para las pruebas y el menú del grupo: qué tipo de anotación es (enlazado = dibujo, estándar = grupo). */
export function isStandardGroup(item: Pick<AnnotationDocument, 'type'>): boolean {
  return item.type === AnnotationType.Group;
}
