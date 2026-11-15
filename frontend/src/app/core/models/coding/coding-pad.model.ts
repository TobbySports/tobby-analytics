import type { CodingPadElementType } from '../generated/CodingPadElementType';

export interface CodingPadElementTypeOption {
  id: CodingPadElementType;
  label: string;
}

// Opciones del desplegable del panel de codificacion. Es solo de la interfaz:
// `label` es una clave de traduccion. El tipo `id` viene generado desde Rust,
// asi que un valor que no exista alla da error aca.
export const CODING_PAD_ELEMENT_TYPE_OPTIONS = [
  { id: 'code', label: 'shared.common.code' },
  { id: 'tag', label: 'shared.common.tag' },
  { id: 'static', label: 'tobby.coding.static' },
] as const satisfies readonly CodingPadElementTypeOption[];
