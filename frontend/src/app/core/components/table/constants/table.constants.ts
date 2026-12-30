import { ColumnType } from '../models/table.model';

/** Escala de la tabla: sus límites y lo que cambia por paso de la rueda. */
export const MinTableScale = 1;
export const MaxTableScale = 3;
export const TableScaleStep = 0.01;

/** Medidas a escala 1, en píxeles. */
export const BaseRowHeightPixels = 22;
export const MinColumnWidth = 40;
export const FallbackColumnWidth = 160;
export const DefaultColumnWidths = {
  [ColumnType.Checkbox]: MinColumnWidth,
  [ColumnType.CheckboxEye]: MinColumnWidth,
  [ColumnType.CheckboxLock]: MinColumnWidth,
  [ColumnType.CheckboxMute]: MinColumnWidth,
  [ColumnType.Color]: MinColumnWidth,
  [ColumnType.Integer]: 60,
  [ColumnType.Number]: 70,
  [ColumnType.Time]: 90,
  [ColumnType.Progress]: 120,
  [ColumnType.Date]: 150,
  [ColumnType.Expandable]: 220,
};

export const DefaultTablePageSize = 25;
/** Al arrastrar sobre una carpeta cerrada, lo que tarda en abrirse (ms). */
export const DragAutoExpandDelay = 700;
