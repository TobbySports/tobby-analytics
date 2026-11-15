export interface VisualizationGroup {
  id: string;
  label: string;
  name: string;
  isCustom: true;
}

// Carpeta nueva y vacia dentro del catalogo de visualizaciones, para que el
// usuario agrupe sus propios presets.
export function createVisualizationGroup(translate: (key: string) => string, name?: string): VisualizationGroup {
  const label = 'tobby.visualizations.newPresetFolder';
  const resolvedName = name ?? translate(label);
  return {
    id: `custom-group|${crypto.randomUUID()}`,
    label,
    name: resolvedName,
    isCustom: true,
  };
}
