// Portado de Metrica Nexus: core/components/table/constants/table.constants.ts
import * as TableModel from '../models/table.model';
export { BaseRowHeightPixels, DefaultColumnWidths, DefaultTablePageSize, DragAutoExpandDelay, DragAutoScrollBandPixels, DragAutoScrollMaxSpeed, DragAutoScrollMinSpeed, FallbackColumnWidth, MaxTableScale, MinColumnWidth, MinTableScale, ScrollEndTolerancePixels, TableScaleStep };
const BaseRowHeightPixels = 22;
const MinTableScale = 1.0;
const MaxTableScale = 3.0;
const TableScaleStep = 0.01;
const DefaultTablePageSize = 25;
const DefaultColumnWidths = {
  [TableModel.ColumnType.Color]: 40,
  [TableModel.ColumnType.Checkbox]: 40,
  [TableModel.ColumnType.CheckboxEye]: 40,
  [TableModel.ColumnType.CheckboxMute]: 40,
  [TableModel.ColumnType.CheckboxLock]: 40,
  [TableModel.ColumnType.Integer]: 60,
  [TableModel.ColumnType.Number]: 70,
  [TableModel.ColumnType.Time]: 90,
  [TableModel.ColumnType.Date]: 150,
  [TableModel.ColumnType.Progress]: 120,
  [TableModel.ColumnType.Expandable]: 220
};
const FallbackColumnWidth = 160;
const MinColumnWidth = 40;
const DragAutoExpandDelay = 700;
const DragAutoScrollBandPixels = 24;
const DragAutoScrollMinSpeed = 2;
const DragAutoScrollMaxSpeed = 14;
const ScrollEndTolerancePixels = 1;
