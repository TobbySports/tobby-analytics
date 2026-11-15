// Portado de Metrica Nexus: core/models/coding/search-query.model.ts
export { SetOperator, InterSetOperator, TimeOperator, SearchTermType, SearchExpressionKind, TextMatchMode };
enum TextMatchMode {
  Exact = 'exact',
  Contains = 'contains',
}
enum SetOperator {
  All = 'ALL',
  One = 'ONE',
  None = 'NONE',
}
enum InterSetOperator {
  And = 'AND',
  Or = 'OR',
}
enum SearchTermType {
  Code = 'code',
  Tag = 'tag',
  TagGroup = 'tag-group',
  Note = 'note',
  TimeFrom = 'time-from',
  TimeUntil = 'time-until',
}
enum TimeOperator {
  TimeFrom = 'time-from',
  TimeUntil = 'time-until',
}
enum SearchExpressionKind {
  Set = 'set',
  Group = 'group',
}
