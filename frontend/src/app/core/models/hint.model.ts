// Portado de Metrica Nexus: core/models/hint.model.ts
export { HintType, HintCollectionType };
enum HintType {
  ImportMedia = 'import-media',
  FieldTracking = 'field-tracking',
  TrimmingClips = 'trimming-clips',
  AddVisualizations = 'add-visualizations',
  ElementsSettingsPanel = 'elements-settings-panel',
  PlayerTracking = 'player-tracking',
}
enum HintCollectionType {
  OpenClip = 'open-clip',
}
