/** Un error en palabras: qué pasó y qué se puede hacer, y el texto original si dice algo más. */
export interface DescribedError {
  text: string;
  detail: string | null;
}

/** Lo que devuelven Windows, Unix, SQLite y el navegador, en palabras. El orden importa: lo más concreto primero. */
const known: readonly [RegExp, string][] = [
  [/ENOSPC|no space left|not enough space|espacio (insuficiente|en (el )?disco)|os error 112\b|disk (is )?full|disk is full|disco lleno/i, 'No queda espacio en el disco. Libera espacio y vuelve a intentarlo.'],
  [/os error (32|33)\b|EBUSY|being used by another process|otro proceso|database is locked|database table is locked/i, 'Otro programa está usando el archivo. Ciérralo y vuelve a intentarlo.'],
  [/os error 5\b|EACCES|EPERM|access is denied|acceso denegado|permission denied|readonly database|read-only/i, 'Windows no deja usar ese archivo o carpeta. Revisa sus permisos o elige otra carpeta.'],
  [/os error (2|3)\b|ENOENT|no such file|cannot find the (file|path)|no puede encontrar (el archivo|la ruta)/i, 'No se encuentra el archivo o la carpeta. Puede que se haya movido, renombrado o borrado.'],
  [/database disk image is malformed|file is not a database/i, 'El archivo del proyecto está dañado. Ábrelo desde «Archivo» para que Tobby intente repararlo.'],
  [/os error 1(0060|0061|1001)\b|connection (refused|timed out|reset)|failed to fetch|network ?error|no route to host/i, 'No hubo respuesta de esa dirección. Revisa la red y que el equipo esté encendido.'],
  [/EIO\b|disk i\/o error|os error (13|21|23|1117)\b|^(error: )?io: /i, 'No se pudo leer o escribir en el disco. Comprueba que siga conectado y vuelve a intentarlo.'],
];
/** Fallos de programación: su texto no le sirve a quien usa la app. */
const internal = /(?:^(?:Type|Reference|Range|Syntax)Error\b)|is not a function|cannot read propert|undefined|\bnull\b|\[object |invalid args|command .* not found|failed to send message|panicked/i;

/** El texto de un error tal como vino, sin traducir. */
export const messageOf = (error: unknown): string => {
  if (error instanceof Error) return (error.name && error.name !== 'Error' ? `${error.name}: ` : '') + error.message;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : String(error ?? '');
};

/** «No se pudo abrir la cámara: <motivo>»: lo que se intentaba se conserva y solo se traduce el motivo. */
const attempt = /^(?:Error: )?(No se (?:pudo|pudieron|puede|pueden)[^:\n]{3,160}): ([\s\S]+)$/;

export function describeError(error: unknown): DescribedError {
  const original = messageOf(error).trim();
  const [, tried, reason] = attempt.exec(original) ?? [];
  if (tried) {
    const why = describeError(reason);
    return { text: why.detail ? `${tried}. ${why.text}` : `${tried}: ${reason}`, detail: why.detail };
  }
  const found = known.find(([pattern]) => pattern.test(original));
  if (found) return { text: found[1], detail: original };
  if (!original || internal.test(original)) return { text: 'Algo falló dentro de Tobby. Vuelve a intentarlo; si se repite, guarda y reinicia la app.', detail: original || null };
  const clean = original.replace(/^(Error: )+/, '');
  return { text: clean[0].toLocaleUpperCase('es') + clean.slice(1), detail: null };
}

/** Solo el texto, para donde no caben los detalles. */
export const errorText = (error: unknown): string => describeError(error).text;

/** Una línea que ya tiene su título: se traduce si es un mensaje del sistema; si no, queda como estaba. */
export function plainLine(line: string): string {
  const { text, detail } = describeError(line);
  return detail ? text : line;
}
