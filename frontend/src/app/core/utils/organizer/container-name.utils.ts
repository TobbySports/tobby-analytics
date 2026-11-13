/**
 * Nombre unico entre hermanos: 'Carpeta', 'Carpeta (2)', 'Carpeta (3)'...
 * Compara exacto (mayusculas incluidas).
 */
export function getUniqueContainerName(baseName: string, siblingNames: Iterable<string>): string {
  const usedNames = new Set(siblingNames);
  if (!usedNames.has(baseName)) {
    return baseName;
  }
  let counter = 2;
  while (usedNames.has(`${baseName} (${counter})`)) {
    counter += 1;
  }
  return `${baseName} (${counter})`;
}
