// Portado de Metrica Nexus: core/models/export/base-export.model.ts
export enum ExportElementType {
  VideoProcess = 'video-process',
  ContainerProcess = 'container-process',
  ShareProcess = 'share-process',
  Timeline = 'timeline',
  Container = 'container',
}
export enum ExportStatus {
  Unknown = 'unknown',
  Pending = 'pending',
  Running = 'running',
  Finished = 'finished',
  Canceled = 'canceled',
  Error = 'error',
}
