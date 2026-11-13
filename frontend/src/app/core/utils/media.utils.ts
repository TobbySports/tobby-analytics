import { invoke } from '@tauri-apps/api/core';
import { getAbsolutePath, WorkspaceInfo } from './workspace.utils';

/** Archivo referenciado por un media (ruta absoluta o relativa al workspace). */
export interface MediaFileMetadata {
  filePath: string;
}

/** Los archivos de un media dentro de un timeline. */
export interface TimelineMediaFiles {
  id?: string;
  video?: MediaFileMetadata | null;
  tracking?: MediaFileMetadata | null;
  calibration?: MediaFileMetadata | null;
  surfaces?: MediaFileMetadata[] | null;
}

function removeFile(path: string): Promise<void> {
  return invoke('remove_path', { path });
}

/** Borra del disco todos los archivos de estos medias. Un fallo no corta el resto. */
export async function removeMediaFiles(workspace: Pick<WorkspaceInfo, 'folderPath'>, medias: readonly TimelineMediaFiles[]): Promise<void> {
  const filesToRemove: string[] = [];
  for (const media of medias) {
    const metadatas = [media.video, media.tracking, media.calibration, ...(media.surfaces ?? [])];
    for (const metadata of metadatas) {
      const filePath = metadata ? getAbsolutePath(workspace, metadata) : '';
      if (filePath) {
        filesToRemove.push(filePath);
      }
    }
  }
  const results = await Promise.allSettled(filesToRemove.map(removeFile));
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error(`Failed to remove media file: ${result.reason}`);
    }
  }
}
