import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaSourceService } from './media-source.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => `asset://${path}` }));

describe('MediaSourceService: imágenes reemplazadas en el disco', () => {
  let modified: Record<string, number | null>;
  let service: MediaSourceService;
  beforeEach(() => {
    modified = { 'logo.png': 10, 'otra.jpg': 5, 'v.mp4': 1 };
    vi.mocked(invoke).mockReset().mockImplementation(async (_command, args) => {
      const path = (args as { path: string }).path;
      if (!(path in modified)) throw new Error('no existe');
      return modified[path];
    });
    service = TestBed.inject(MediaSourceService);
  });

  it('la dirección cambia cuando cambia el archivo; la de un vídeo, no', async () => {
    expect(await service.getFileUrl('logo.png')).toBe('asset://logo.png?v=10');
    expect(await service.getFileUrl('v.mp4')).toBe('asset://v.mp4');
    modified['logo.png'] = 20;
    modified['v.mp4'] = 2; // Uno que se está grabando cambia sin parar.
    expect(await service.getFileUrl('logo.png')).toBe('asset://logo.png?v=20');
    expect(await service.getFileUrl('v.mp4')).toBe('asset://v.mp4');
  });

  it('al volver a la ventana avisa solo de las que cambiaron', async () => {
    await service.getFileUrl('logo.png');
    await service.getFileUrl('otra.jpg');
    await service.checkImages();
    expect(service.changedImages().size).toBe(0);
    modified['logo.png'] = 20;
    globalThis.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect([...service.changedImages()]).toEqual(['logo.png']));
  });

  it('si la imagen desaparece se queda la que había, y al volver se carga', async () => {
    await service.getFileUrl('logo.png');
    delete modified['logo.png'];
    await service.checkImages();
    expect(service.changedImages().size).toBe(0);
    modified['logo.png'] = 30;
    await service.checkImages();
    expect([...service.changedImages()]).toEqual(['logo.png']);
  });
});
