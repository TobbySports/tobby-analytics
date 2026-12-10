import { describe, expect, it } from 'vitest';
import { classifyDiskError, type NotificationKey } from './notifications-center.service';

const Keys: NotificationKey[] = [
  'workspaceRequired', 'fileNoLongerExists', 'containerExport', 'videoExport', 'videoShare', 'videoConversion',
  'captureVideoFileReferenced', 'captureVideoFileInUse', 'captureConnectionError', 'captureError', 'captureInactivity', 'captureFinished',
  'cameraAccessDenied', 'microphoneAccessDenied', 'importXmlError', 'exportXmlError', 'exportCsvError',
  'importCodingTemplateError', 'exportCodingTemplateError', 'userConnected', 'userDisconnected',
  'noDiskSpace', 'ioError', 'unknownError', 'createWorkspaceError',
];

describe('catálogo de notificaciones (como la referencia)', () => {
  it('cada aviso tiene título y texto en español y en inglés', async () => {
    // Las pruebas corren en Node: se leen los archivos de idioma que publica la app.
    const fs: any = await import('node:' + 'fs');
    const cwd = (globalThis as any).process.cwd();
    for (const locale of ['es', 'en']) {
      const file = JSON.parse(fs.readFileSync(`${cwd}/public/i18n/${locale}.json`, 'utf8'));
      for (const key of Keys) {
        expect(file.notifications[key]?.title, `${locale}:${key}`).toBeTruthy();
        expect(file.notifications[key]?.description, `${locale}:${key}`).toBeTruthy();
      }
      for (const extra of ['containerExport.error', 'videoExport.error', 'videoExport.invalidLocation', 'videoShare.error', 'videoConversion.error', 'videoConversion.regionOutsideVideo']) {
        const [key, field] = extra.split('.');
        expect(file.notifications[key][field], `${locale}:${extra}`).toBeTruthy();
      }
    }
  });

  it('reconoce disco lleno y errores de lectura/escritura de Windows y Unix', () => {
    expect(classifyDiskError(new Error('There is not enough space on the disk. (os error 112)'))).toBe('noDiskSpace');
    expect(classifyDiskError('ENOSPC: no space left on device')).toBe('noDiskSpace');
    expect(classifyDiskError('Access is denied. (os error 5)')).toBe('ioError');
    expect(classifyDiskError('The process cannot access the file because it is being used by another process. (os error 32)')).toBe('ioError');
    expect(classifyDiskError('El archivo XML no tiene eventos')).toBeNull();
  });
});
