import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseType } from '../../models/database/database-type.model';
import { DatabaseService } from '../database/database-service/database.service';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { OrganizerService } from '../organizer/organizer.service';
import { NotificationsCenterService } from '../notifications-center.service';
import { CommunicationService } from '../communication/communication.service';
import { estimateVideoBitrate, liveDiskNeeded, LiveCaptureService, LiveInactivityMs, LiveTickMs, type LiveSource, type LiveStartOptions } from './live-capture.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const OUTPUT = '/proyecto/partido.mp4';

describe('sesión de Live (como la captura de Metrica)', () => {
  /** Cuadros que dice Rust que llegaron al codificador. Cambiarlo simula el paso del tiempo en la fuente. */
  let frames = 0;
  /** Respuesta de `live_status` (sin los cuadros). */
  let status: { running: boolean; connected: boolean; error: string | null; idleMs: number; audioLost: boolean };
  /** Respuesta de `live_stop`; `durationMs` 0 significa que el archivo no se pudo leer. */
  let stopReply: { path: string; durationMs: number };
  /** Respuesta de `live_preview`: vacía si no hay imagen nueva. */
  let previewReply: ArrayBuffer;
  let elements: Map<string, any>;
  let metadata: Map<string, Record<string, unknown>>;
  let organizer: Record<string, ReturnType<typeof vi.fn>>;
  let live: LiveCaptureService;
  let communication: Record<string, any>;
  let streamVideo = false;

  /** Avanza un tick de Live: lo que Rust reporta se refleja en la app. */
  async function tick(): Promise<void> {
    await vi.advanceTimersByTimeAsync(LiveTickMs);
  }

  const camera = (fps = 30): LiveSource => ({ input: { kind: 'device', videoName: 'USB2.0 HD UVC WebCam', inputCodec: 'mjpeg', audioName: null }, width: 1280, height: 720, fps });
  const opts = (): LiveStartOptions => ({ workspaceId: 'ws', parentId: null, outputPath: OUTPUT, bitrate: 4_492_800 });
  /** La próxima llamada a `live_start` falla (las demás siguen igual). */
  function failLiveStart(message: string): void {
    const base = vi.mocked(invoke).getMockImplementation()!;
    let failed = false;
    vi.mocked(invoke).mockImplementation(async (command: string, args?: any) => {
      if (command === 'live_start' && !failed) {
        failed = true;
        throw new Error(message);
      }
      return base(command, args);
    });
  }
  /** Fuente abierta y grabando: devuelve el id de la secuencia. */
  async function record(fps = 30): Promise<string> {
    await live.openSource(camera(fps));
    return live.start(opts());
  }

  beforeEach(() => {
    streamVideo = false;
    vi.useFakeTimers();
    frames = 0;
    status = { running: true, connected: true, error: null, idleMs: 0, audioLost: false };
    stopReply = { path: OUTPUT, durationMs: 0 };
    previewReply = new ArrayBuffer(0);
    vi.spyOn(performance, 'now').mockImplementation(() => frames * 33);
    vi.mocked(invoke).mockReset().mockImplementation(async (command: string) => {
      if (command === 'live_status') return { ...status, frames, recording: true, paused: false };
      if (command === 'live_stop') return stopReply;
      if (command === 'live_preview') return previewReply;
      if (command === 'recording_recover' || command === 'path_exists') return false;
      return undefined;
    });
    elements = new Map();
    metadata = new Map();
    organizer = {
      addTimelines: vi.fn((_ws: string, docs: any[]) => { docs.forEach((d) => elements.set(d._id, structuredClone(d))); return docs; }),
      getElementFromMemory: vi.fn((_ws: string, id: string) => elements.get(id) ?? null),
      getElementsByWorkspaceId: vi.fn(() => [...elements.values()]),
      updateElements: vi.fn((prev: any[], payloads: any[]) => prev.map((p, i) => { const next = { ...p, ...payloads[i] }; elements.set(p._id, next); return next; })),
      removeElements: vi.fn((items: any[]) => { items.forEach((i) => elements.delete(i._id)); return items; }),
    };
    communication = {
      liveSharing: signal(true),
      publishLiveStart: vi.fn(async () => undefined),
      publishLiveStop: vi.fn(async () => undefined),
      shouldStreamVideo: vi.fn(() => streamVideo),
      startVideo: vi.fn(async () => undefined),
      stopVideo: vi.fn(async () => undefined),
    };
    const ongoing = {
      get data() { return { captureByTimelineId: Object.fromEntries(metadata) }; },
      setCaptureTimeline: vi.fn((id: string, data: Record<string, unknown>) => metadata.set(id, { ...(metadata.get(id) ?? {}), ...data })),
      getCaptureTimeline: vi.fn((id: string) => metadata.get(id) ?? null),
      removeCaptureTimeline: vi.fn(async (id: string) => { metadata.delete(id); }),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: OrganizerService, useValue: organizer },
        { provide: LocalStorageService, useValue: { ongoingMetadata: ongoing } },
        { provide: CommunicationService, useValue: communication },
      ],
    });
    live = TestBed.inject(LiveCaptureService);
  });

  afterEach(() => {
    live.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('fuente', () => {
    it('se abre antes de grabar y pasa de esperar señal a lista', async () => {
      status.connected = false;
      await live.openSource(camera());
      expect(invoke).toHaveBeenCalledWith('live_open', { id: 'live', spec: camera() });
      expect(live.sourceState()).toBe('waiting');
      status.connected = true;
      await tick();
      expect(live.sourceState()).toBe('ready');
      expect(live.state()).toBe('idle');
    });

    it('si no se puede abrir, queda en error con el motivo', async () => {
      vi.mocked(invoke).mockRejectedValueOnce(new Error('no se pudo abrir el micrófono'));
      await expect(live.openSource(camera())).rejects.toThrow('micrófono');
      expect(live.sourceState()).toBe('error');
      expect(live.error()).toContain('micrófono');
    });

    it('después de un error puede reconectar exactamente la misma fuente', async () => {
      vi.mocked(invoke).mockRejectedValueOnce(new Error('la cámara está ocupada'));
      await expect(live.openSource(camera())).rejects.toThrow('ocupada');
      await live.reconnectSource();
      expect(live.sourceState()).toBe('waiting');
      expect(invoke).toHaveBeenLastCalledWith('live_open', { id: 'live', spec: camera() });
    });

    it('cerrarla suelta la cámara y borra la vista previa', async () => {
      await live.openSource(camera());
      await live.closeSource();
      expect(invoke).toHaveBeenCalledWith('live_close', { id: 'live' });
      expect(live.sourceState()).toBe('closed');
      expect(live.preview()).toBeNull();
    });

    it('la vista previa muestra la última imagen que entrega Rust', async () => {
      const created = vi.fn(() => 'blob:vista-1');
      const revoked = vi.fn();
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked }));
      const bytes = new Uint8Array(8 + 4);
      new DataView(bytes.buffer).setBigUint64(0, 7n, true);
      bytes.set([0xff, 0xd8, 0xff, 0xd9], 8);
      previewReply = bytes.buffer;
      await live.openSource(camera());
      // Rust toma la vista previa del grabador para los celulares: aquí solo se anuncia la fuente.
      expect(communication['publishLiveStart']).toHaveBeenCalledWith(camera(), 'live');
      await tick();
      expect(live.preview()).toBe('blob:vista-1');
      // La siguiente consulta pide solo imágenes posteriores a la n.º 7.
      expect(invoke).toHaveBeenCalledWith('live_preview', { id: 'live', after: 7 });
    });

    it('si la fuente se cae sin estar grabando, queda en error y se cierra', async () => {
      await live.openSource(camera());
      status = { ...status, running: false, error: 'la transmisión se cortó o no se pudo abrir la dirección' };
      await tick();
      expect(live.sourceState()).toBe('error');
      expect(live.error()).toContain('se cortó');
      expect(invoke).toHaveBeenCalledWith('live_close', { id: 'live' });
    });

    it('si se corta el audio, avisa y la captura sigue', async () => {
      await record();
      status.audioLost = true;
      frames = 30;
      await tick();
      expect(live.warning()).toContain('audio');
      expect(live.state()).toBe('recording');
    });

    it('no se puede grabar sin una fuente abierta', async () => {
      await expect(live.start(opts())).rejects.toThrow('Abre una fuente');
      expect(elements.size).toBe(0);
    });

    it('no se cambia de fuente mientras se graba', async () => {
      await record();
      await expect(live.openSource(camera(25))).rejects.toThrow('Termina la captura');
    });
  });

  describe('grabación', () => {
    it('crea la secuencia al empezar, con el archivo final y marcada como capturando', async () => {
      const id = await record();
      expect(live.state()).toBe('recording');
      expect(live.timelineId()).toBe(id);
      expect(elements.get(id).medias[0].video).toMatchObject({ filePath: OUTPUT, isCapturing: true, fps: 30 });
      expect(invoke).toHaveBeenCalledWith('live_start', {
        id: 'live', outputPath: OUTPUT, bitrate: 4_492_800, codec: 'h264', hardwareAcceleration: true, hls: false,
      });
      expect(communication['startVideo']).not.toHaveBeenCalled();
    });

    it('avisa si el disco no alcanza para un partido, sin impedir grabar', async () => {
      expect(liveDiskNeeded(4_872_000, false)).toBe(4_500_000_000);
      expect(liveDiskNeeded(4_872_000, true)).toBe(9_000_000_000);
      const base = vi.mocked(invoke).getMockImplementation()!;
      vi.mocked(invoke).mockImplementation(async (command: string, args?: any) => (command === 'live_disk_free' ? 3_000_000_000 : base(command, args)));
      streamVideo = true;
      await record();
      expect(invoke).toHaveBeenCalledWith('live_disk_free', { path: OUTPUT });
      expect(live.state()).toBe('recording');
      expect(live.warning()).toContain('3 GB libres');
      expect(live.warning()).toContain('con el video compartido');
    });

    it('con Live compartido, la captura sale también como video para los celulares', async () => {
      streamVideo = true;
      const id = await record();
      expect(invoke).toHaveBeenCalledWith('live_start', expect.objectContaining({ hls: true }));
      expect(communication['startVideo']).toHaveBeenCalledWith(id, 'live');
      await live.stop();
      // Se deja de ofrecer antes de que Rust cierre el archivo y borre la lista HLS.
      const stopVideo = vi.mocked(communication['stopVideo']).mock.invocationCallOrder[0];
      const liveStop = vi.mocked(invoke).mock.calls.findIndex(([command]) => command === 'live_stop');
      expect(communication['stopVideo']).toHaveBeenCalledWith(id);
      expect(stopVideo).toBeLessThan(vi.mocked(invoke).mock.invocationCallOrder[liveStop]);
    });

    it('entrega a Rust el códec y la preferencia de aceleración elegidos', async () => {
      await live.openSource(camera());
      await live.start({ ...opts(), videoCodec: 'h265', hardwareAcceleration: false });
      expect(invoke).toHaveBeenCalledWith('live_start', expect.objectContaining({ codec: 'h265', hardwareAcceleration: false }));
    });

    it('la duración sigue a los cuadros que llegan, sin guardar cada paso en la base', async () => {
      const id = await record();
      frames = 30;
      await tick();
      expect(live.elapsed()).toBe(1000);
      expect(elements.get(id).length).toBe(1000);
      expect(organizer['updateElements'].mock.calls.every((call) => call[2] === false)).toBe(true);
    });

    it('la duración se guarda en los metadatos en curso para la recuperación', async () => {
      const id = await record();
      frames = 75; // 2.5 s
      await tick();
      expect(metadata.get(id)).toMatchObject({ filePath: OUTPUT, duration: 2500 });
    });

    it('al terminar deja la duración final, quita el capturando, guarda una sola vez y la fuente sigue abierta', async () => {
      const id = await record();
      frames = 60; // 2 s
      await tick();
      const result = await live.stop();
      expect(result).toBe(id);
      expect(invoke).toHaveBeenCalledWith('live_stop', { id: 'live' });
      expect(live.state()).toBe('idle');
      expect(live.sourceState()).toBe('ready');
      const final = elements.get(id);
      expect(final.medias[0].video.isCapturing).toBe(false);
      expect(final.length).toBe(2000);
      expect(organizer['updateElements'].mock.calls.filter((call) => call[2] === true)).toHaveLength(1);
      expect(organizer['removeElements']).not.toHaveBeenCalled();
    });

    it('se puede grabar otra captura sin reabrir la fuente', async () => {
      const first = await record();
      frames = 30;
      await tick();
      await live.stop();
      const second = await live.start({ ...opts(), outputPath: '/proyecto/segundo.mp4' });
      expect(second).not.toBe(first);
      expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === 'live_open')).toHaveLength(1);
      expect(live.elapsed()).toBe(0);
    });

    it('al terminar, la duración final es la del archivo y no la de los cuadros en vivo', async () => {
      const id = await record();
      frames = 60;
      await tick();
      stopReply = { path: OUTPUT, durationMs: 1800 };
      await live.stop();
      expect(elements.get(id).length).toBe(1800);
      expect(elements.get(id).medias[0].video.length).toBe(1800);
    });

    it('si no se grabó nada, la secuencia se quita', async () => {
      const id = await record();
      await live.stop();
      expect(elements.has(id)).toBe(false);
      expect(organizer['removeElements']).toHaveBeenCalled();
    });

    it('con la fuente abierta se prepara la secuencia «01» y grabar la reutiliza con el nombre del archivo', async () => {
      await live.openSource(camera());
      const prepared = live.prepare('ws', null);
      expect(live.preparedTimelineId()).toBe(prepared);
      expect(elements.get(prepared)).toMatchObject({ name: '01' });
      expect(elements.get(prepared).medias[0].video).toMatchObject({ filePath: '', isCapturing: false });
      // Preparar otra vez no crea otra.
      expect(live.prepare('ws', null)).toBe(prepared);
      const id = await live.start(opts());
      expect(id).toBe(prepared);
      expect(elements.size).toBe(1);
      expect(elements.get(id).name).toBe('partido');
      expect(elements.get(id).medias[0].video).toMatchObject({ filePath: OUTPUT, isCapturing: true });
      expect(live.preparedTimelineId()).toBeNull();
    });

    it('la siguiente preparada se numera «02»; cerrar la fuente la deja en el organizador sin vista previa', async () => {
      await live.openSource(camera());
      const first = live.prepare('ws', null);
      await live.closeSource();
      expect(live.preparedTimelineId()).toBeNull();
      expect(elements.has(first)).toBe(true);
      await live.openSource(camera());
      const second = live.prepare('ws', null);
      expect(elements.get(second).name).toBe('02');
    });

    it('si el codificador no arranca con una secuencia preparada, esta vuelve a quedar lista', async () => {
      await live.openSource(camera());
      const prepared = live.prepare('ws', null);
      failLiveStart('ya existe el archivo');
      await expect(live.start(opts())).rejects.toThrow('ya existe');
      expect(elements.get(prepared)).toMatchObject({ name: '01' });
      expect(elements.get(prepared).medias[0].video.filePath).toBe('');
      expect(live.preparedTimelineId()).toBe(prepared);
    });

    it('si el codificador no arranca, quita la secuencia y no queda en estado grabando', async () => {
      await live.openSource(camera());
      failLiveStart('ya existe el archivo');
      await expect(live.start(opts())).rejects.toThrow('ya existe');
      expect(live.state()).toBe('idle');
      expect(elements.size).toBe(0);
      expect(live.error()).toContain('ya existe');
    });

    it('no permite dos capturas a la vez', async () => {
      await record();
      await expect(live.start(opts())).rejects.toThrow('Ya hay una captura');
    });

    it('usa los cuadros por segundo de la fuente para medir el tiempo', async () => {
      await record(25);
      frames = 25;
      await tick();
      expect(live.elapsed()).toBe(1000);
    });

    it('en pausa la línea de tiempo se queda quieta y al reanudar sigue desde donde se quedó', async () => {
      await record();
      frames = 30;
      await tick();
      await live.pause();
      expect(live.state()).toBe('paused');
      expect(invoke).toHaveBeenCalledWith('live_pause', { id: 'live' });
      // Rust descarta los cuadros en pausa: el contador no sube aunque pase el tiempo.
      await tick();
      await tick();
      expect(live.elapsed()).toBe(1000);
      await live.resume();
      expect(live.state()).toBe('recording');
      expect(invoke).toHaveBeenCalledWith('live_resume', { id: 'live' });
      frames = 45;
      await tick();
      expect(live.elapsed()).toBe(1500);
    });

    it('se puede terminar desde pausa, con los cuadros que llegaron antes de la pausa', async () => {
      const id = await record();
      frames = 60;
      await tick();
      await live.pause();
      await live.stop();
      expect(elements.get(id).length).toBe(2000);
      expect(live.state()).toBe('idle');
    });

    it('no se puede pausar sin una captura grabando', async () => {
      await live.pause();
      expect(invoke).not.toHaveBeenCalledWith('live_pause', expect.anything());
      expect(live.state()).toBe('idle');
    });

    it('si la cámara se desconecta, se cierra lo grabado y se avisa', async () => {
      const id = await record();
      frames = 120;
      await tick();
      status = { ...status, running: false, error: 'la cámara se desconectó o FFmpeg se detuvo' };
      await tick();
      expect(live.error()).toContain('se desconectó');
      expect(live.state()).toBe('idle');
      expect(live.sourceState()).toBe('error');
      expect(elements.get(id).length).toBe(4000);
      expect(elements.get(id).medias[0].video.isCapturing).toBe(false);
    });

    it('sin señal durante 45 s mientras se graba, la captura se detiene con aviso', async () => {
      const id = await record();
      frames = 90;
      await tick();
      status.idleMs = LiveInactivityMs - 1;
      await tick();
      expect(live.state()).toBe('recording');
      status.idleMs = LiveInactivityMs;
      await tick();
      expect(live.state()).toBe('idle');
      expect(live.error()).toContain('45 segundos');
      expect(elements.get(id).length).toBe(3000);
      // La fuente no se cierra: puede volver la señal.
      expect(live.sourceState()).not.toBe('closed');
    });

    it('avisos de la referencia: inactividad (sin «terminada»), terminada, cámara denegada y archivo ya usado', async () => {
      const notices = TestBed.inject(NotificationsCenterService);
      const titles = () => notices['_notifications$'].value.map((n: { title: unknown }) => n.title);
      await record();
      frames = 60;
      await tick();
      status.idleMs = LiveInactivityMs;
      await tick();
      expect(titles()).toEqual(['notifications.captureInactivity.title']);
      status.idleMs = 0;
      frames = 0;
      await live.start(opts()).catch(() => undefined);
      expect(titles()[0]).toBe('notifications.captureVideoFileReferenced.title');
      await live.start({ ...opts(), outputPath: '/proyecto/otro.mp4' });
      frames = 90;
      await tick();
      await live.stop();
      expect(titles()[0]).toBe('notifications.captureFinished.title');
      const previous = vi.mocked(invoke).getMockImplementation()!;
      vi.mocked(invoke).mockImplementation(async (command: string, args?: any) => {
        if (command === 'live_open') throw new Error('Camera access denied by the user');
        return previous(command, args);
      });
      await live.openSource(camera()).catch(() => undefined);
      expect(titles()[0]).toBe('notifications.cameraAccessDenied.title');
    });

    it('en pausa la inactividad no cuenta', async () => {
      await record();
      frames = 30;
      await tick();
      await live.pause();
      status.idleMs = LiveInactivityMs * 2;
      await tick();
      expect(live.state()).toBe('paused');
      expect(live.error()).toBeNull();
    });
  });

  describe('clips y recuperación', () => {
    it('un clip guardado durante la captura se cierra al terminar, sin pasar del final real', async () => {
      const id = await record();
      frames = 240; // 8 s
      await tick();
      elements.set('video|clip', { _id: 'video|clip', workspaceId: 'ws', medias: [{ video: { filePath: OUTPUT, isCapturing: true } }], end: 5000, endOffset: 0, startOffset: 3000 });
      metadata.set('video|clip', { requestedEnd: 7000 });
      await live.stop();
      const clip = elements.get('video|clip');
      const source = elements.get(id);
      expect(clip.medias[0].video.isCapturing).toBe(false);
      expect(clip.end).toBe(source.end);
      // El fin pedido (7 s) queda dentro de la captura: se recorta lo que sobra después.
      expect(clip.endOffset).toBe(source.end - 7000);
    });

    it('un clip que pide más de lo grabado llega hasta el final real', async () => {
      const id = await record();
      frames = 90; // 3 s
      await tick();
      elements.set('video|clip', { _id: 'video|clip', workspaceId: 'ws', medias: [{ video: { filePath: OUTPUT, isCapturing: true } }], end: 3000, endOffset: 0, startOffset: 0 });
      metadata.set('video|clip', { requestedEnd: 10000 });
      await live.stop();
      expect(elements.get('video|clip').endOffset).toBe(0);
      expect(elements.get('video|clip').end).toBe(elements.get(id).end);
    });

    it('al abrir un proyecto, una captura que quedó a medias se cierra con lo guardado', async () => {
      elements.set('video|rota', { _id: 'video|rota', workspaceId: 'ws', medias: [{ video: { filePath: '/proyecto/rota.mp4', isCapturing: true, fps: 25 } }], length: 1000, end: 960, endOffset: 0 });
      metadata.set('video|rota', { filePath: '/proyecto/rota.mp4', duration: 4000 });
      vi.mocked(invoke).mockImplementation(async (command: string) => (command === 'recording_recover' ? true : undefined));
      const recovered = await live.recoverInterrupted('ws');
      expect(recovered).toBe(1);
      expect(invoke).toHaveBeenCalledWith('recording_recover', { path: '/proyecto/rota.mp4' });
      const rota = elements.get('video|rota');
      expect(rota.medias[0].video.isCapturing).toBe(false);
      expect(rota.length).toBe(4000);
      expect(metadata.has('video|rota')).toBe(false);
    });

    it('una captura interrumpida sin archivo ni temporal se quita', async () => {
      elements.set('video|vacia', { _id: 'video|vacia', workspaceId: 'ws', medias: [{ video: { filePath: '/proyecto/vacia.mp4', isCapturing: true } }], length: 0 });
      metadata.set('video|vacia', { filePath: '/proyecto/vacia.mp4', duration: 0 });
      await live.recoverInterrupted('ws');
      expect(elements.has('video|vacia')).toBe(false);
    });

    it('si el vídeo no aparece, la secuencia y sus eventos se conservan y se avisa', async () => {
      const clip = (id: string) => ({ _id: id, workspaceId: 'ws', medias: [{ video: { filePath: `/externo/${id}.mp4`, isCapturing: true, fps: 25 } }], length: 1000 });
      elements.set('con-duracion', clip('con-duracion'));
      metadata.set('con-duracion', { filePath: '/externo/con-duracion.mp4', duration: 4000 });
      // Sin duración guardada, vale hasta el último evento.
      elements.set('con-eventos', clip('con-eventos'));
      const events = [{ timelineId: 'con-eventos', endTime: 7000 }, { timelineId: 'otra', endTime: 90_000 }];
      vi.spyOn(TestBed.inject(DatabaseService), 'get').mockReturnValue({ getAll: (type: DatabaseType) => (type === DatabaseType.CodingEvent ? events : []) } as never);
      const notify = vi.spyOn(TestBed.inject(NotificationsCenterService), 'addNotification');
      vi.mocked(invoke).mockImplementation(async () => false);
      expect(await live.recoverInterrupted('ws')).toBe(2);
      expect(['con-duracion', 'con-eventos'].map((id) => [elements.get(id)?.length, elements.get(id)?.medias[0].video.isCapturing])).toEqual([[4000, false], [7000, false]]);
      expect(notify).toHaveBeenCalledTimes(2);
    });

    it('no recupera mientras hay una captura en curso', async () => {
      await record();
      expect(await live.recoverInterrupted('ws')).toBe(0);
    });
  });
});

describe('bitrate estimado (fórmula de Metrica)', () => {
  it('ancho × alto × cuadros × factor de calidad × 0,025', () => {
    expect(estimateVideoBitrate(1280, 720, 30, 'high')).toBe(4_492_800);
    expect(estimateVideoBitrate(1920, 1080, 30, 'highest')).toBe(15_552_000);
    expect(estimateVideoBitrate(1280, 720, 30, 'lowest')).toBe(1_036_800);
  });

  it('sin cuadros informados usa 30', () => {
    expect(estimateVideoBitrate(1280, 720, 0, 'medium')).toBe(estimateVideoBitrate(1280, 720, 30, 'medium'));
  });
});
