// Recortar caracteres al principio o al final sin expresiones regulares.
// Un patrón como /[. ]+$/ vuelve a probar desde cada posición del texto y puede
// tardar de forma cuadrática con entradas largas; un recorrido simple es lineal.

/** Quita del final todos los caracteres que estén en `chars`. */
export function trimEndChars(value: string, chars: string): string {
  let end = value.length;
  while (end > 0 && chars.includes(value[end - 1])) end -= 1;
  return value.slice(0, end);
}

/** Quita del principio todos los caracteres que estén en `chars`. */
export function trimStartChars(value: string, chars: string): string {
  let start = 0;
  while (start < value.length && chars.includes(value[start])) start += 1;
  return value.slice(start);
}

/** Quita del principio y del final todos los caracteres que estén en `chars`. */
export function trimChars(value: string, chars: string): string {
  return trimStartChars(trimEndChars(value, chars), chars);
}
