/** Tipos de documento de un proyecto. Están guardados en los proyectos: no cambiar sus valores ni su orden. */
export enum DatabaseType {
  Container = 'container', Timeline = 'timeline', Annotation = 'annotation', CodingCode = 'coding-code', CodingEvent = 'coding-event',
  CodingTag = 'coding-tag', CodingTagGroup = 'coding-tag-group', CodingImport = 'coding-import', CodingStatic = 'coding-static',
  CodingLink = 'coding-link',
}
