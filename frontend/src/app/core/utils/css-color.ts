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
