// Orden "natural" de nombres: 'Clip 2' antes que 'Clip 10', sin distinguir
// mayusculas ni acentos ('Ávila' junto a 'Avila', 'Øystein' entre las O).

// La cantidad de digitos se codifica como un caracter desde '0': mas digitos = numero mayor.
const DigitCountCharOffset = '0'.charCodeAt(0);
const DiacriticsRegex = /[̀-ͯ]/g;
// eslint-disable-next-line no-control-regex
const NonAsciiRegex = /[^\u0000-\u007f]/;
const DigitsRegex = /\d+/g;
const LeadingZerosRegex = /^0+(?=\d)/;
// Letras que NFD no separa en base + acento.
const NonDecomposableFolds = new Map([
  ['ø', 'o'],
  ['æ', 'ae'],
  ['œ', 'oe'],
  ['ß', 'ss'],
  ['ł', 'l'],
  ['đ', 'd'],
  ['ð', 'd'],
  ['þ', 'th'],
  ['ı', 'i'],
  ['ħ', 'h'],
  ['ŧ', 't'],
  ['ĳ', 'ij'],
]);
const NonDecomposableRegex = new RegExp(`[${[...NonDecomposableFolds.keys()].join('')}]`, 'g');

export interface NaturalSortKey {
  collation: string;
  value: string;
}

export function naturalSortKey(value: string): NaturalSortKey {
  return { collation: collationOf(value), value };
}

export function compareNaturalSortKeys(left: NaturalSortKey, right: NaturalSortKey): number {
  return compareParts(left.collation, left.value, right.collation, right.value);
}

/** Un comparador por ordenamiento (cachea las claves que calcula). */
export function createNaturalComparator(): (left: string, right: string) => number {
  const collations = new Map<string, string>();
  const cached = (value: string) => {
    let collation = collations.get(value);
    if (collation === undefined) {
      collation = collationOf(value);
      collations.set(value, collation);
    }
    return collation;
  };
  return (left, right) => compareParts(cached(left), left, cached(right), right);
}

function compareParts(leftCollation: string, leftValue: string, rightCollation: string, rightValue: string): number {
  if (leftCollation !== rightCollation) {
    return leftCollation < rightCollation ? -1 : 1;
  }
  if (leftValue !== rightValue) {
    return leftValue < rightValue ? -1 : 1;
  }
  return 0;
}

function collationOf(value: string): string {
  if (!NonAsciiRegex.test(value)) {
    return value.toLowerCase().replace(DigitsRegex, encodeDigitRun);
  }
  const folded = value
    .normalize('NFD')
    .replace(DiacriticsRegex, '')
    .toLowerCase()
    .replace(NonDecomposableRegex, (char) => NonDecomposableFolds.get(char) ?? char);
  return folded.replace(DigitsRegex, encodeDigitRun);
}

/** '007' y '7' -> '17' (largo + digitos sin ceros a la izquierda). */
function encodeDigitRun(digits: string): string {
  const significant = digits.replace(LeadingZerosRegex, '');
  return `${String.fromCharCode(DigitCountCharOffset + significant.length)}${significant}`;
}
