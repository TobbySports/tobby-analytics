// Formas chicas que envuelven cada valor editable de una opcion de
// renderizado. Separar "value" de otros campos permite que la UI marque un
// campo como editado/tocado sin mezclar eso con el dato en si.
export interface ValueField {
  value: number;
}
export interface CheckedField {
  checked: boolean;
}
export interface ColorField {
  color: string;
}
export interface TextField {
  text: string;
}
export interface SelectedField<T extends string = string> {
  selected: T;
}
export interface ValuesField<T> {
  values: T[];
}
export interface Vector2 {
  x: ValueField;
  y: ValueField;
}
export interface Vector3 {
  x: ValueField;
  y: ValueField;
  z: ValueField;
}
