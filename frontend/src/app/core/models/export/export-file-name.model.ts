// Portado de Metrica Nexus: core/models/export/export-file-name.model.ts
export { ExportFileNamePartType, ExportFileNameSeparatorType };
enum ExportFileNamePartType {
  Name = 'name',
  ContainerName = 'container-name',
  Notes = 'notes',
  Tags = 'tags',
  StartTime = 'start-time',
  Order = 'order',
  FreeText = 'free-text',
}
enum ExportFileNameSeparatorType {
  None = 'none',
  Hyphen = 'hyphen',
  Underscore = 'underscore',
  Dot = 'dot',
}
