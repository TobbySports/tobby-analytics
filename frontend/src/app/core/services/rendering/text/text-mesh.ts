import * as THREE from 'three';
import { preloadFont, Text } from 'troika-three-text';
import { DEFAULT_FONT_ID } from '../../../constants/font.constants';
import { rememberGlyphSheet } from './shared-glyphs';
import { getSystemFontUrl, loadSystemFonts, needsSystemFonts } from './system-fonts';

/**
 * Lo que se usa de un texto de troika (SDF: nitido con cualquier zoom). Es
 * una malla de three.js; `sync` arma la geometria en segundo plano y avisa.
 */
export interface TextMeshLike extends THREE.Mesh {
  text: string;
  font: string | null;
  fontSize: number;
  color: THREE.ColorRepresentation;
  fillOpacity: number;
  outlineColor: THREE.ColorRepresentation;
  outlineOpacity: number;
  outlineBlur: number | string;
  outlineWidth: number | string;
  outlineOffsetX: number | string;
  outlineOffsetY: number | string;
  maxWidth: number;
  letterSpacing: number;
  lineHeight: number | string;
  textAlign: string;
  anchorX: number | string;
  anchorY: number | string;
  depthOffset: number;
  sdfGlyphSize: number;
  sync(callback?: () => void): void;
  dispose(): void;
}

export type TextMeshFactory = () => TextMeshLike;

/** Fuentes incluidas en la app (Inter, licencia OFL): no se baja nada de internet. */
const FontUrls: Readonly<Record<string, Record<string, string>>> = {
  [DEFAULT_FONT_ID]: {
    regular: 'assets/fonts/inter-latin-400-normal.woff',
    bold: 'assets/fonts/inter-latin-700-normal.woff',
  },
};

/** Tamano del glifo SDF (mas grande = esquinas mas finas, mas memoria). */
export const TextGlyphSize = 64;

export { loadSystemFonts, needsSystemFonts, setSystemFontLoader, type SystemFontEntry } from './system-fonts';

/** URL de la fuente; si no existe se usa Inter (normal o negrita). */
export function getFontUrl(fontFamily: string | null | undefined, typeface: string | null | undefined = 'regular'): string {
  const face = typeface ?? 'regular';
  const family = fontFamily ?? DEFAULT_FONT_ID;
  const own = FontUrls[family];
  if (own) {
    return own[face] ?? own['regular'] ?? FontUrls[DEFAULT_FONT_ID]['regular'];
  }
  const system = getSystemFontUrl(family, face);
  if (system) return system;
  const fallback = FontUrls[DEFAULT_FONT_ID];
  return fallback[face.includes('bold') ? 'bold' : 'regular'] ?? fallback['regular'];
}

const preloaded = new Map<string, Promise<void>>();

/**
 * Deja lista una fuente (la busca en el sistema si hace falta y la lee) para
 * que un texto se dibuje con ella desde el primer cuadro (ej. miniaturas).
 */
export async function prepareFont(fontFamily: string | null | undefined, typeface: string | null | undefined = 'regular'): Promise<void> {
  if (needsSystemFonts(fontFamily)) await loadSystemFonts();
  const url = getFontUrl(fontFamily, typeface);
  if (!preloaded.has(url)) {
    preloaded.set(url, new Promise<void>((resolve) => preloadFont({ font: url, sdfGlyphSize: TextGlyphSize }, resolve)));
  }
  await preloaded.get(url);
}

/** Textos que troika está armando ahora: el export los espera al llegar a un tramo con dibujos. */
export const PendingTexts = { count: 0 };

/** Texto real de troika con la fuente local. */
export const createTroikaText: TextMeshFactory = () => {
  const text = new Text() as unknown as TextMeshLike;
  text.font = getFontUrl(DEFAULT_FONT_ID);
  text.sdfGlyphSize = TextGlyphSize;
  const events = text as unknown as { addEventListener(type: string, listener: () => void): void };
  events.addEventListener('syncstart', () => PendingTexts.count++);
  events.addEventListener('synccomplete', () => {
    PendingTexts.count--;
    rememberGlyphSheet(text);
  });
  return text;
};

/** Texto simple con las opciones de siempre (numeros de cancha, etiquetas...). */
export function createLabelText(factory: TextMeshFactory, content: string, color: THREE.ColorRepresentation, fontSize = 0.0225): TextMeshLike {
  const text = factory();
  text.text = content;
  text.color = color;
  text.fontSize = fontSize;
  text.textAlign = 'center';
  text.anchorX = 'center';
  text.anchorY = 'middle';
  text.depthOffset = -1;
  return text;
}
