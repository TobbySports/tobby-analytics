// Modelo del panel «Configuración de Elemento» (como la referencia): cada
// tipo de dibujo tiene pestañas (Editar, Componentes, Tracking, Efectos) con
// secciones y controles. Las definiciones vienen de element-settings.data.ts;
// lo que en la referencia es una función (ocultar, deshabilitar, completar
// opciones, menús) queda como una regla con nombre que implementa
// element-settings.rules.ts.

/** Regla con nombre (ver element-settings.rules.ts). */
export interface SettingsRule {
  rule: string;
}

export type SettingsControlType = 'Slider' | 'Positional' | 'Color' | 'Dropdown' | 'Checkbox' | 'TextBox' | 'Path' | 'List' | 'Custom' | 'Group';
export type SettingsUnit = 'NoUnit' | 'Percentage' | 'Degree' | 'Seconds' | 'Minutes';
export type SettingsTabType = 'Favorites' | 'All' | 'Edit' | 'Components' | 'Tracking' | 'Effects';

/** Elemento de un menú contextual (los separadores no tienen id). */
export interface SettingsMenuItem {
  id?: string;
  label?: string;
  separator?: boolean;
  checked?: boolean;
  hide?: boolean;
  children?: SettingsMenuItem[];
}

/** Rango de un número (deslizador o eje de una posición). */
export interface SettingsNumberValues {
  unit?: SettingsUnit;
  value?: number;
  min: number;
  max: number;
  step: number;
  decimals: number;
  label?: string;
}

export interface SettingsDropdownOption {
  id: string;
  label: string;
  value?: string;
}

export interface SettingsControl {
  id: string;
  label: string;
  type: SettingsControlType;
  values: any;
  alias?: SettingsRule;
  isHidden?: SettingsRule;
  isDisabled?: SettingsRule;
  fillValues?: SettingsRule;
  fillMenu?: SettingsRule;
  onClickMenu?: SettingsRule;
  menu?: SettingsMenuItem[];
  hideMenu?: boolean;
  /** Control propio (variables de texto, editor de transición). */
  component?: string;
}

export interface SettingsGroup {
  id: string;
  label: string;
  type: 'Group';
  components: SettingsControl[];
  showCheckbox?: boolean;
  checked?: boolean;
  backgroundColor?: string;
  textColor?: string;
  checkboxBorderColor?: string;
  icon?: string;
  /** Ayuda (ⓘ) y botón del encabezado, por nombre. */
  hint?: string;
  button?: string;
  isHidden?: SettingsRule;
  isDisabled?: SettingsRule;
  fillValues?: SettingsRule;
  fillMenu?: SettingsRule;
  onClickMenu?: SettingsRule;
  menu?: SettingsMenuItem[];
  hideMenu?: boolean;
  hideHeader?: boolean;
  /** Deshabilitada siempre (la transformación de un grupo estándar). */
  disabled?: boolean;
}

export interface SettingsTab {
  type: SettingsTabType;
  label: string;
  groups: SettingsGroup[];
}

/** Transición tal como está en el catálogo de la referencia. */
export interface CatalogTransition {
  id: string;
  type: 'in' | 'out' | 'loop';
  duration: number;
  direction?: 'normal' | 'alternate' | 'reverse';
  loop?: boolean;
  offsetFactor?: number;
  amplitudeFactor?: number;
  targetParams: { id: string; from: number; to: number; container: string; key: string; data?: any }[];
}

/** Catálogo por clase (In/Out/Loop) y por familia ('common', 'Line', 'Ring'...). */
export type TransitionCatalog = Readonly<Record<'In' | 'Out' | 'Loop', Readonly<Record<string, readonly CatalogTransition[]>>>>;

// -- Unidades -----------------------------------------------------------------

/** Lo que se ve en el control (la referencia muestra «pt» cuando no hay unidad). */
export const UnitLabels: Readonly<Record<SettingsUnit, string>> = {
  NoUnit: 'pt',
  Percentage: '%',
  Degree: '°',
  Seconds: 's',
  Minutes: 'm',
};

/**
 * Factor entre lo guardado y lo que se ve (como `getFactorUnit` de la
 * referencia): guardado = visto × factor. Porcentaje 0,01; grados π/180;
 * segundos 1000 (se guardan milisegundos).
 */
export function unitFactor(unit: SettingsUnit | undefined): number {
  switch (unit) {
    case 'Percentage':
      return 0.01;
    case 'Degree':
      return Math.PI / 180;
    case 'Seconds':
      return 1000;
    default:
      return 1;
  }
}

/** Valor guardado → valor que se muestra (redondeado a los decimales del control). */
export function toDisplay(stored: number, values: Pick<SettingsNumberValues, 'unit' | 'decimals'>): number {
  const shown = stored / unitFactor(values.unit);
  return Number(shown.toFixed(Math.max(0, Math.min(10, values.decimals ?? 3))));
}

/** Valor mostrado → valor que se guarda. */
export function fromDisplay(shown: number, values: Pick<SettingsNumberValues, 'unit'>): number {
  return shown * unitFactor(values.unit);
}

// -- Rutas ----------------------------------------------------------------------

/** Partes de una ruta como 'scale.x', 'targetParams[0].data.z.value'. */
export function pathParts(path: string): string[] {
  return path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
}

export function getAt(object: unknown, path: string): any {
  let current: any = object;
  for (const part of pathParts(path)) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

/** Escribe en una ruta creando lo que falte (como `_.set`). */
export function setAt(object: Record<string, any>, path: string, value: unknown): void {
  const parts = pathParts(path);
  let current: any = object;
  parts.forEach((part, i) => {
    if (i === parts.length - 1) {
      current[part] = value;
      return;
    }
    if (current[part] === null || typeof current[part] !== 'object') current[part] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    current = current[part];
  });
}
