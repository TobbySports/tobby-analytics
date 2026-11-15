// Nombre de archivo seguro en Windows, macOS y Linux (como la libreria
// `sanitize-filename`): reemplaza caracteres prohibidos, nombres reservados
// de Windows, puntos/espacios finales y limita a 255 bytes.

const IllegalRe = /[/?<>\\:*|"]/g;
// eslint-disable-next-line no-control-regex
const ControlRe = /[\x00-\x1f\x80-\x9f]/g;
const ReservedRe = /^\.+$/;
const WindowsReservedRe = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const WindowsTrailingRe = /[. ]+$/;

function truncateUtf8(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  let result = '';
  for (const char of text) {
    if (encoder.encode(result + char).length > maxBytes) {
      break;
    }
    result += char;
  }
  return result;
}

export function sanitizeFilename(input: string, options: { replacement?: string } = {}): string {
  const replacement = options.replacement ?? '';
  const sanitized = input
    .replace(IllegalRe, replacement)
    .replace(ControlRe, replacement)
    .replace(ReservedRe, replacement)
    .replace(WindowsReservedRe, replacement)
    .replace(WindowsTrailingRe, replacement);
  return truncateUtf8(sanitized, 255);
}
