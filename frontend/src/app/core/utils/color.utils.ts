import * as THREE from 'three';

/** Color leido de un texto CSS: canales 0..255 y alfa 0..1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const HexRegex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Lee `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(...)` y `rgba(...)`.
 * `null` si no lo entiende.
 */
export function parseCssColor(color: string): Rgba | null {
  const text = color.trim();
  const hex = HexRegex.exec(text);
  if (hex) {
    let digits = hex[1];
    if (digits.length <= 4) {
      digits = digits
        .split('')
        .map((d) => d + d)
        .join('');
    }
    const value = (i: number) => Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16);
    return { r: value(0), g: value(1), b: value(2), a: digits.length === 8 ? value(3) / 255 : 1 };
  }
  const fn = /^rgba?\(([^)]*)\)$/i.exec(text);
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean).map((part) => Number.parseFloat(part));
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      const alpha = parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1;
      return { r: parts[0], g: parts[1], b: parts[2], a: Math.min(1, Math.max(0, alpha)) };
    }
  }
  return null;
}

/** Color de three.js (sin alfa); negro si no se entiende el texto. */
export function cssToThreeColor(color: string): THREE.Color {
  const rgba = parseCssColor(color);
  return rgba ? new THREE.Color().setRGB(rgba.r / 255, rgba.g / 255, rgba.b / 255, THREE.SRGBColorSpace) : new THREE.Color(0x000000);
}

/** Alfa del color (1 si no tiene o no se entiende). */
export function cssAlpha(color: string): number {
  return parseCssColor(color)?.a ?? 1;
}

/** Texto claro u oscuro que se lee bien sobre ese color (por su brillo). */
export function getContrastColor(color: string, threshold = 130, lightColor = '#f1f1f1', darkColor = '#1f1f1f'): string {
  const rgba = parseCssColor(color);
  if (!rgba) {
    return lightColor;
  }
  const brightness = rgba.r * 0.299 + rgba.g * 0.587 + rgba.b * 0.114;
  return brightness > threshold ? darkColor : lightColor;
}
