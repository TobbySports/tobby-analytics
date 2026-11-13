import { DEFAULT_FONT_ID } from '../../../constants/font.constants';

// Fuentes instaladas en el sistema, como la referencia: los textos piden una
// familia y un estilo (`impact` + `regular`) y se usa el archivo instalado en
// Windows. Se buscan una sola vez, recién cuando un texto pide una fuente que
// no es la incluida; mientras tanto se dibuja con Inter.
//
// Módulo sin dependencias pesadas: la app lo configura al arrancar sin cargar
// three.js ni el lector de textos.

/** Una fuente instalada en el sistema: `impact|regular` → URL para leer el archivo. */
export interface SystemFontEntry {
  id: string;
  url: string;
  /** Familia y estilo (para elegirlos en el panel), como `impact` / «Impact» y `regular` / «Regular». */
  familyId?: string;
  familyName?: string;
  typefaceId?: string;
  typefaceName?: string;
}

let systemFontLoader: (() => Promise<readonly SystemFontEntry[]>) | null = null;
let systemFonts: ReadonlyMap<string, string> | null = null;
let systemFontEntries: readonly SystemFontEntry[] = [];
let systemFontsLoading: Promise<void> | null = null;

/** Cómo buscar las fuentes del sistema (lo pone la app; en las pruebas no hay). */
export function setSystemFontLoader(loader: (() => Promise<readonly SystemFontEntry[]>) | null): void {
  systemFontLoader = loader;
  systemFonts = null;
  systemFontEntries = [];
  systemFontsLoading = null;
}

/** Busca las fuentes del sistema (una vez); termina cuando ya se pueden usar. */
export function loadSystemFonts(): Promise<void> {
  if (systemFonts || !systemFontLoader) return Promise.resolve();
  systemFontsLoading ??= systemFontLoader()
    .then((fonts) => {
      systemFonts = new Map(fonts.map((f) => [f.id, f.url]));
      systemFontEntries = fonts;
    })
    .catch((error) => {
      console.warn('No se pudieron leer las fuentes del sistema', error);
      systemFonts = new Map();
    });
  return systemFontsLoading;
}

/** Si la familia pide una fuente del sistema que todavía no se buscó. */
export function needsSystemFonts(fontFamily: string | null | undefined): boolean {
  return !!fontFamily && fontFamily !== DEFAULT_FONT_ID && !systemFonts && !!systemFontLoader;
}

/** Estilos parecidos, por si la fuente no trae el pedido (como "normal" en vez de "regular"). */
const TypefaceAliases: Readonly<Record<string, readonly string[]>> = {
  regular: ['regular', 'normal', 'book', 'roman'],
  bold: ['bold', 'negrita'],
  italic: ['italic', 'oblique', 'cursiva'],
  'bold-italic': ['bold-italic', 'bold-oblique', 'negrita-cursiva'],
};

/**
 * URL de una fuente del sistema, o `null` si no está (o todavía no se
 * buscaron: en ese caso empieza a buscarlas).
 */
export function getSystemFontUrl(family: string, face: string): string | null {
  if (!systemFonts) {
    if (systemFontLoader) void loadSystemFonts();
    return null;
  }
  for (const candidate of [...(TypefaceAliases[face] ?? [face]), ...TypefaceAliases['regular']]) {
    const url = systemFonts.get(`${family}|${candidate}`);
    if (url) return url;
  }
  return null;
}

export interface FontOption {
  id: string;
  label: string;
}

/** La fuente incluida (como la referencia, «Default» con su único estilo). */
export const DefaultFontOption: FontOption = { id: DEFAULT_FONT_ID, label: 'Default' };
export const DefaultTypefaceOption: FontOption = { id: 'regular', label: 'Default' };

const compareLabels = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

/**
 * Familias para elegir, como la referencia: la incluida y las del sistema por
 * nombre (sin las que no se pueden leer: Noto Sans y STIX).
 */
export function fontFamilyOptions(): FontOption[] {
  const families = new Map<string, string>();
  for (const font of systemFontEntries) {
    if (!font.familyId || !font.familyName || font.familyName.startsWith('Noto Sans ') || font.familyName.startsWith('STIX')) continue;
    if (!families.has(font.familyId)) families.set(font.familyId, font.familyName);
  }
  return [DefaultFontOption, ...[...families].map(([id, label]) => ({ id, label })).sort((a, b) => compareLabels(a.label, b.label))];
}

/** Estilos de una familia (la incluida sólo tiene uno). */
export function fontTypefaceOptions(familyId: string): FontOption[] {
  if (familyId === DEFAULT_FONT_ID) return [DefaultTypefaceOption];
  const faces = systemFontEntries.filter((f) => f.familyId === familyId && f.typefaceId).map((f) => ({ id: f.typefaceId!, label: f.typefaceName ?? f.typefaceId! }));
  return faces.length ? faces.sort((a, b) => compareLabels(a.label, b.label)) : [DefaultTypefaceOption];
}
