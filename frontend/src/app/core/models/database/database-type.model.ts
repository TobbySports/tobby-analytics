// Portado de Metrica Nexus: core/models/database/database-type.model.ts
export { DatabaseType, getDatabaseName };
// NOTE: Don't modify order or values of the existing enums because there are logic based on them.
enum DatabaseType {
  Container = 'container',
  Timeline = 'timeline',
  Annotation = 'annotation',
  CodingCode = 'coding-code',
  CodingEvent = 'coding-event',
  CodingTag = 'coding-tag',
  CodingTagGroup = 'coding-tag-group',
  CodingImport = 'coding-import',
  CodingStatic = 'coding-static',
  CodingLink = 'coding-link',
}
function getDatabaseName(type: DatabaseType): string {
  return `${type}s`;
}
