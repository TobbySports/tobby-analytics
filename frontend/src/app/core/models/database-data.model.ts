// Portado de Metrica Nexus: core/models/database-data.model.ts
export { DatabaseDataAction };
enum DatabaseDataAction {
  Add = 'add',
  Update = 'update',
  Remove = 'remove',
  Load = 'load',
  Initialized = 'initial-set',
}
