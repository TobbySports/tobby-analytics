/** Partes con las que se arma el nombre de un archivo exportado. */
export enum ExportFileNamePartType {
  Name = 'name', ContainerName = 'container-name', Notes = 'notes', Tags = 'tags', StartTime = 'start-time', Order = 'order', FreeText = 'free-text',
}

export enum ExportFileNameSeparatorType {
  None = 'none', Hyphen = 'hyphen', Underscore = 'underscore', Dot = 'dot',
}
