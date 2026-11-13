import { ElementSettingsData } from './element-settings.data';
import type { SettingsGroup, SettingsTab } from './element-settings.model';

// La herramienta «Imagen» es propia de Tobby (en la referencia una imagen es
// una forma con relleno de imagen): usa el mismo panel que la forma, con su
// sección de componente para la imagen, su color y su tamaño.

const ImageGroup: SettingsGroup = {
  id: 'isVisible',
  label: 'Imagen',
  type: 'Group',
  showCheckbox: true,
  checked: true,
  checkboxBorderColor: '#171717',
  fillValues: { rule: 'fillValuesComponentGroupBox' },
  components: [
    { id: 'sprite', label: 'Imagen', type: 'Path', values: { path: '', openDialog: true, filterType: 'Image', selectDirectory: false } },
    { id: 'color', label: 'Color', type: 'Color', values: { color: '#ffffff' } },
    { id: 'sizeAll', label: 'Tamaño', type: 'Slider', values: { unit: 'Percentage', value: 0.2, min: 1, max: 500, step: 1, decimals: 0 } },
  ],
};

export const SpriteLayout: readonly SettingsTab[] = ElementSettingsData['ShapePlanar'].map((tab) =>
  tab.type === 'Components' ? { ...tab, groups: [ImageGroup] } : tab,
);
