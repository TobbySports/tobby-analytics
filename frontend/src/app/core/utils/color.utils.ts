import * as THREE from 'three';
import { parseCssColor } from './css-color';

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
