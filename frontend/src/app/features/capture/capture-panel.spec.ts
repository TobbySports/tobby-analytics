import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { CaptureDevicesService, type CaptureDevice, type CaptureDeviceSetting } from '../../core/services/capture/capture-devices.service';
import { estimateVideoBitrate, LiveCaptureService } from '../../core/services/capture/live-capture.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { DefaultCaptureSelection, type CaptureSelection } from '../../core/services/local-storage/capture-local-storage';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { CapturePanelComponent } from './capture-panel.component';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { CodingService } from '../../core/services/coding/coding.service';
import { DatabaseService } from '../../core/services/database/database-service/database.service';

const CAMERA = 'USB2.0 HD UVC WebCam';
const FORMAT: CaptureDeviceSetting = { label: '1280x720 mjpeg @30', minFramerate: 30, maxFramerate: 30, width: 1280, height: 720, pixelFormat: '', codec: 'mjpeg', hasVideo: true, hasAudio: false };
const MIC = 'Micrófono (Realtek(R) Audio)';
/** Cámara y formato ya elegidos en una sesión anterior. */
const SAVED_CAMERA: Partial<CaptureSelection> = { videoName: CAMERA, formatLabel: FORMAT.label };

interface SetupOptions {
  followLiveTime?: boolean;
  /** Selección guardada de la sesión anterior (lo que falte usa los valores por defecto). */
  selection?: Partial<CaptureSelection>;
  /** Dispositivos que ve Windows ahora mismo. */
  connected?: CaptureDevice[];
  /** Respuesta a «¿Detener la grabación?» (por defecto, sí). */
  stopAnswer?: 'ok' | '';
  /** Secuencia abierta en la app (sin ninguna, abrir la fuente prepara la de captura). */
  openTimeline?: { _id: string } | null;
}

function setup(options: SetupOptions = {}): Record<string, any> {
  const liveState = signal<'idle' | 'recording' | 'paused' | 'saving'>('idle');
  const sourceState = signal<'closed' | 'opening' | 'waiting' | 'ready' | 'error'>('closed');
  const elapsedMs = signal(0);
  const live = {
    state: liveState, sourceState, elapsed: elapsedMs, error: signal(null), warning: signal(null), preview: signal<string | null>(null),
    openSource: vi.fn(async () => { sourceState.set('ready'); }),
    reconnectSource: vi.fn(async () => { sourceState.set('waiting'); }),
    closeSource: vi.fn(async () => { sourceState.set('closed'); }),
    probeUrl: vi.fn(async () => ({ width: 1920, height: 1080, fps: 25, videoStream: 0, audioStream: 0 })),
    serverAddress: vi.fn(async (port: number, path: string) => `rtmp://192.168.1.4:${port}/${path}`),
    start: vi.fn(async () => { liveState.set('recording'); elapsedMs.set(1000); return 'video|tl-1'; }),
    stop: vi.fn(async () => { liveState.set('idle'); return 'video|tl-1'; }),
    pause: vi.fn(async () => { liveState.set('paused'); }),
    resume: vi.fn(async () => { liveState.set('recording'); }),
    dispose: vi.fn(),
    preparedTimelineId: signal<string | null>(null),
    prepare: vi.fn(() => 'video|preparada'),
  };
  const devices = signal<CaptureDevice[]>(options.connected ?? [
    { name: CAMERA, alternativeName: '', kind: 'video', isDeckLink: false },
    { name: MIC, alternativeName: '', kind: 'audio', isDeckLink: false },
  ]);
  const devicesService = {
    devices, error: signal(null),
    audioDevices: () => devices().filter((device) => device.kind === 'audio'),
    refresh: vi.fn(async () => undefined),
    settings: vi.fn(async () => [FORMAT]),
  };
  let profiles: any[] = [];
  const storage = {
    app: { followLiveTime: options.followLiveTime ?? true, setFollowLiveTime: vi.fn() },
    capture: {
      selection: { ...DefaultCaptureSelection, ...options.selection },
      setSelection: vi.fn(),
      get profiles() { return profiles; },
      saveProfile: vi.fn((profile: any) => {
        profiles = [...profiles.filter((item) => item.id !== profile.id), structuredClone(profile)];
      }),
      removeProfile: vi.fn((id: string) => { profiles = profiles.filter((item) => item.id !== id); }),
    },
  };
  const dialogs = { showSaveDialog: vi.fn(async () => '/proyecto/grabacion.mp4') };
  const popups = { showActionPopup: vi.fn(async () => ({ actionType: options.stopAnswer ?? 'ok' })) };
  const databases = { get: vi.fn(() => ({ folderPath: '/proyecto' })) };
  TestBed.configureTestingModule({ providers: [
    { provide: BlockingPopupService, useValue: popups },
    { provide: CodingService, useValue: { timeline: signal(options.openTimeline ?? null) } },
    { provide: DatabaseService, useValue: databases },
    { provide: LiveCaptureService, useValue: live },
    { provide: CaptureDevicesService, useValue: devicesService },
    { provide: LocalStorageService, useValue: storage },
    { provide: FileDialogService, useValue: dialogs },
  ] });
  return { live, storage, devicesService, dialogs, popups };
}

/** Panel listo: la selección guardada ya se cargó (es asíncrona). */
async function ready(workspaceId: string | null = 'ws-1') {
  const fixture = TestBed.createComponent(CapturePanelComponent);
  fixture.componentRef.setInput('workspaceId', workspaceId);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

const text = (fixture: { nativeElement: unknown }) => (fixture.nativeElement as HTMLElement).textContent ?? '';

describe('captura de Live: ventana de ajustes', () => {
  it('«Ajustes de captura» abre la ventana con los tres tipos de fuente y la codificación', async () => {
    setup();
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    cmp.tabMenuAction('live-settings');
    fixture.detectChanges();
    const dialog = (fixture.nativeElement as HTMLElement).querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open') || dialog.open).toBe(true);
    const options = [...dialog.querySelectorAll('select option')].map((o) => o.textContent?.trim());
    expect(options).toEqual(expect.arrayContaining(['Dispositivo (cámara)', 'Transmisión por URL', 'Servidor de captura', 'Automático', 'Manual', 'Sin audio', MIC]));
    expect(dialog.textContent).toContain('Bitrate (Mbps)');
    fixture.destroy();
  });

  it('«Seguir borde en vivo» se alterna y se guarda en los ajustes de la app', async () => {
    const { storage } = setup({ followLiveTime: true });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    expect(cmp.followLive()).toBe(true);
    cmp.tabMenuAction('follow-live');
    expect(cmp.followLive()).toBe(false);
    expect(storage.app.setFollowLiveTime).toHaveBeenLastCalledWith(false);
    fixture.destroy();
  });

  it('con la fuente abierta no se puede cambiar de fuente', async () => {
    setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    await (fixture.componentInstance as any).openSource();
    (fixture.componentInstance as any).tabMenuAction('live-settings');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Cierra la fuente para cambiarla');
    fixture.destroy();
  });
});

describe('captura de Live: fuente recordada', () => {
  it('al abrir la app vuelve a elegir la cámara, el formato y el micrófono guardados', async () => {
    setup({ selection: { ...SAVED_CAMERA, audioName: MIC } });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    expect(cmp.dsDevice()).toBe(CAMERA);
    expect(cmp.dsFormat()).toBe(FORMAT.label);
    expect(cmp.dsAudio()).toBe(MIC);
    expect(cmp.savedDeviceMissing()).toBe('');
    fixture.destroy();
  });

  it('la primera vez ya vienen elegidos la primera cámara, su formato y el primer micrófono (como Metrica)', async () => {
    setup();
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    expect(cmp.dsDevice()).toBe(CAMERA);
    expect(cmp.dsFormat()).toBe(FORMAT.label);
    expect(cmp.dsAudio()).toBe(MIC);
    // En Automático el bitrate ya es el del formato, antes de abrir la fuente.
    expect(cmp.bitrateMbps()).toBe(Math.round(estimateVideoBitrate(FORMAT.width, FORMAT.height, FORMAT.maxFramerate, 'high') / 100_000) / 10);
    fixture.destroy();
  });

  it('si la cámara guardada no está conectada, se avisa y no se elige otra sola', async () => {
    setup({ selection: SAVED_CAMERA, connected: [] });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    expect(cmp.savedDeviceMissing()).toContain('no está conectada');
    expect(cmp.dsDevice()).toBe('');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('no está conectada');
    fixture.destroy();
  });

  it('elegir cámara, micrófono, tipo de fuente o codificación se guarda para la próxima vez', async () => {
    const { storage } = setup();
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    await cmp.selectDsDevice(CAMERA);
    expect(storage.capture.setSelection).toHaveBeenLastCalledWith(expect.objectContaining({ videoName: CAMERA, formatLabel: FORMAT.label, audioName: MIC }));
    cmp.setAudio('');
    expect(storage.capture.setSelection).toHaveBeenLastCalledWith(expect.objectContaining({ audioName: '' }));
    cmp.setAudio(MIC);
    expect(storage.capture.setSelection).toHaveBeenLastCalledWith(expect.objectContaining({ audioName: MIC }));
    cmp.setKind('url');
    cmp.setUrl('rtmp://servidor/live/partido');
    expect(storage.capture.setSelection).toHaveBeenLastCalledWith(expect.objectContaining({ sourceKind: 'url', url: 'rtmp://servidor/live/partido' }));
    cmp.setEncodingMode('manual');
    cmp.setBitrate(2);
    expect(storage.capture.setSelection).toHaveBeenLastCalledWith(expect.objectContaining({ encodingMode: 'manual', bitrateMbps: 2 }));
    fixture.destroy();
  });
});

describe('captura de Live: fuentes', () => {
  it('abrir la fuente de cámara entrega el dispositivo, el formato y el micrófono elegidos, y muestra la vista previa', async () => {
    const { live } = setup({ selection: { ...SAVED_CAMERA, audioName: MIC } });
    const fixture = await ready();
    expect(await (fixture.componentInstance as any).openSource()).toBe(true);
    expect(live['openSource']).toHaveBeenCalledWith({ input: { kind: 'device', videoName: CAMERA, inputCodec: 'mjpeg', audioName: MIC }, width: 1280, height: 720, fps: 30 });
    live['preview'].set('blob:vista');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.preview img')?.getAttribute('src')).toBe('blob:vista');
    expect(text(fixture)).toContain('Cerrar fuente');
    fixture.destroy();
  });

  it('una URL se comprueba antes de abrirla y se abre con lo que dice el sondeo', async () => {
    const { live } = setup({ selection: { sourceKind: 'url', url: 'rtmp://servidor/live/partido' } });
    const fixture = await ready();
    expect(await (fixture.componentInstance as any).openSource()).toBe(true);
    expect(live['probeUrl']).toHaveBeenCalledWith('rtmp://servidor/live/partido');
    expect(live['openSource']).toHaveBeenCalledWith({ input: { kind: 'url', url: 'rtmp://servidor/live/partido', videoStream: 0, audioStream: 0 }, width: 1920, height: 1080, fps: 25 });
    fixture.destroy();
  });

  it('si la URL no responde, no se abre y se dice por qué', async () => {
    const { live } = setup({ selection: { sourceKind: 'url', url: 'rtmp://nadie/live' } });
    live['probeUrl'].mockRejectedValueOnce(new Error('no se pudo abrir la transmisión'));
    const fixture = await ready();
    expect(await (fixture.componentInstance as any).openSource()).toBe(false);
    expect(live['openSource']).not.toHaveBeenCalled();
    expect((fixture.componentInstance as any).message()).toContain('no se pudo abrir la transmisión');
    fixture.destroy();
  });

  it('el servidor de captura muestra la dirección para transmitir y se abre con su puerto y ruta', async () => {
    const { live } = setup({ selection: { sourceKind: 'server', serverPort: 1935, serverPath: 'live/app', serverHasAudio: true } });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    cmp.tabMenuAction('live-settings');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text(fixture)).toContain('rtmp://192.168.1.4:1935/live/app');
    expect(await cmp.openSource()).toBe(true);
    expect(live['openSource']).toHaveBeenCalledWith({ input: { kind: 'server', port: 1935, path: 'live/app', hasAudio: true }, width: 1280, height: 720, fps: 30 });
    fixture.destroy();
  });

  it('el servidor usa el formato configurado y normaliza dimensiones impares', async () => {
    const { live, storage } = setup({ selection: { sourceKind: 'server' } });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    cmp.setServer({ serverWidth: 1919, serverHeight: 1081, serverFps: 50 });
    expect(await cmp.openSource()).toBe(true);
    expect(live['openSource']).toHaveBeenCalledWith(expect.objectContaining({ width: 1918, height: 1080, fps: 50 }));
    expect(storage.capture.setSelection).toHaveBeenLastCalledWith(expect.objectContaining({ serverWidth: 1918, serverHeight: 1080, serverFps: 50 }));
    fixture.destroy();
  });

  it('sin cámara elegida, no abre la fuente ni graba, y lo dice', async () => {
    const { live } = setup({ connected: [] });
    const fixture = await ready();
    await (fixture.componentInstance as any).startRecording();
    expect(live['openSource']).not.toHaveBeenCalled();
    expect(live['start']).not.toHaveBeenCalled();
    expect((fixture.componentInstance as any).message()).toContain('Elige una cámara');
    fixture.destroy();
  });
});

describe('captura de Live: codificación', () => {
  it('en Automático graba con calidad Alta y el bitrate estimado de la fuente', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    await (fixture.componentInstance as any).startRecording();
    // 1280 × 720 × 30 × 6,5 × 0,025
    expect(live['start']).toHaveBeenCalledWith(expect.objectContaining({ bitrate: 4_492_800 }));
    fixture.destroy();
  });

  it('en Manual graba con el bitrate escrito, y cambiar la calidad propone su estimado', async () => {
    const { live } = setup({ selection: { ...SAVED_CAMERA, encodingMode: 'manual', quality: 'high', bitrateMbps: 2 } });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    await cmp.startRecording();
    expect(live['start']).toHaveBeenCalledWith(expect.objectContaining({ bitrate: 2_000_000 }));
    cmp.setQuality('lowest');
    expect(cmp.bitrateMbps()).toBe(1); // 1 036 800 b/s redondeado a 0,1 Mbps
    fixture.destroy();
  });

  it('volver a Automático fija la calidad en Alta', async () => {
    setup({ selection: { ...SAVED_CAMERA, encodingMode: 'manual', quality: 'lowest', bitrateMbps: 1 } });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    cmp.setEncodingMode('automatic');
    expect(cmp.quality()).toBe('high');
    expect(cmp.bitrateMbps()).toBe(4.5);
    fixture.destroy();
  });

  it('guarda, recupera y elimina un perfil completo de fuente y codificación', async () => {
    const { storage } = setup({ selection: { ...SAVED_CAMERA, videoCodec: 'h265', hardwareAcceleration: false } });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    cmp.profileName.set('Cámara táctica');
    cmp.saveProfile();
    const id = cmp.selectedProfileId();
    expect(storage.capture.saveProfile).toHaveBeenCalledWith(expect.objectContaining({
      id, name: 'Cámara táctica', selection: expect.objectContaining({ videoCodec: 'h265', hardwareAcceleration: false }),
    }));
    cmp.setVideoCodec('h264');
    cmp.setHardwareAcceleration(true);
    await cmp.loadProfile(id);
    expect(cmp.videoCodec()).toBe('h265');
    expect(cmp.hardwareAcceleration()).toBe(false);
    cmp.removeProfile();
    expect(storage.capture.removeProfile).toHaveBeenCalledWith(id);
    expect(cmp.profiles()).toEqual([]);
    fixture.destroy();
  });
});

describe('captura de Live: grabar', () => {
  it('sin fuente de vídeo abre el reloj de codificación y no pide un archivo', async () => {
    const { live, dialogs } = setup({ selection: { sourceKind: 'none' } });
    const fixture = await ready();
    await (fixture.componentInstance as any).startRecording();
    expect(live['openSource']).toHaveBeenCalledWith({ input: { kind: 'none' }, width: 1920, height: 1080, fps: 30 });
    expect(dialogs.showSaveDialog).not.toHaveBeenCalled();
    expect(live['start']).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws-1', outputPath: '' }));
    fixture.destroy();
  });

  it('grabar abre la fuente si hace falta, la secuencia nace al empezar y se termina sin importar otra vez', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    await (fixture.componentInstance as any).startRecording();
    fixture.detectChanges();
    expect(live['openSource']).toHaveBeenCalledTimes(1);
    expect(live['start']).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws-1', outputPath: '/proyecto/grabacion.mp4' }));
    expect(text(fixture)).toContain('Grabando');
    await (fixture.componentInstance as any).stopRecording();
    fixture.detectChanges();
    expect(live['stop']).toHaveBeenCalledTimes(1);
    expect(text(fixture)).toContain('Grabación terminada');
    // La fuente sigue abierta para la siguiente captura.
    expect(live['closeSource']).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('abrir la fuente sin secuencia abierta prepara la de captura (como «01» en Metrica); con una abierta, no', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    await (fixture.componentInstance as any).openSource();
    expect(live['prepare']).toHaveBeenCalledWith('ws-1', null);
    fixture.destroy();
    TestBed.resetTestingModule();
    const other = setup({ selection: SAVED_CAMERA, openTimeline: { _id: 'video|otra' } });
    const second = await ready();
    await (second.componentInstance as any).openSource();
    expect(other['live']['prepare']).not.toHaveBeenCalled();
    second.destroy();
  });

  it('con la secuencia preparada abierta, cerrar el panel no suelta la cámara', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    live.preparedTimelineId.set('video|preparada');
    fixture.destroy();
    expect(live['closeSource']).not.toHaveBeenCalled();
  });

  it('terminar pide confirmación (como Metrica); si se cancela, la grabación sigue', async () => {
    const { live, popups } = setup({ selection: SAVED_CAMERA, stopAnswer: '' });
    const fixture = await ready();
    await (fixture.componentInstance as any).startRecording();
    await (fixture.componentInstance as any).stopRecording();
    expect(popups.showActionPopup).toHaveBeenCalledTimes(1);
    expect(live['stop']).not.toHaveBeenCalled();
    expect(live.state()).toBe('recording');
    fixture.destroy();
  });

  it('propone guardar la grabación en la carpeta «capturas» del proyecto', async () => {
    const { dialogs } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    const path = await (fixture.componentInstance as any).suggestedRecordingPath('ws-1');
    // Sin Tauri no se puede crear la carpeta: se propone solo el nombre; con ella, la ruta del proyecto.
    expect(path === 'grabacion.mp4' || path === '/proyecto/capturas/grabacion.mp4').toBe(true);
    expect(dialogs.showSaveDialog).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('con la fuente ya abierta, grabar no la vuelve a abrir', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    await cmp.openSource();
    await cmp.startRecording();
    expect(live['openSource']).toHaveBeenCalledTimes(1);
    expect(live['start']).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('si la secuencia reconstruye el panel durante la captura, retoma el tiempo del servicio', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    let fixture = await ready();
    await (fixture.componentInstance as any).startRecording();
    fixture.destroy();

    live.elapsed.set(4_200);
    fixture = await ready();
    expect((fixture.componentInstance as any).elapsed()).toBe(4_200);
    fixture.detectChanges();
    expect(text(fixture)).toContain('0:04,2');
    fixture.destroy();
  });

  it('el botón alterna pausa y reanudar, y «Crear nueva captura» no interrumpe una grabación', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready();
    const cmp = fixture.componentInstance as any;
    await cmp.startRecording();
    fixture.detectChanges();
    cmp.togglePause();
    await fixture.whenStable();
    expect(live['pause']).toHaveBeenCalledTimes(1);
    fixture.detectChanges();
    expect(text(fixture)).toContain('Reanudar grabación');
    cmp.newCapture();
    expect((fixture.nativeElement as HTMLElement).querySelector('dialog')?.hasAttribute('open')).toBe(false);
    cmp.togglePause();
    await fixture.whenStable();
    expect(live['resume']).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('sin proyecto abierto no empieza a grabar', async () => {
    const { live } = setup({ selection: SAVED_CAMERA });
    const fixture = await ready(null);
    await (fixture.componentInstance as any).startRecording();
    expect(live['start']).not.toHaveBeenCalled();
    expect((fixture.componentInstance as any).message()).toContain('Abre un proyecto');
    fixture.destroy();
  });

  it('al cerrar el panel sin grabar se suelta la fuente; grabando, se deja', async () => {
    const first = setup({ selection: SAVED_CAMERA });
    let fixture = await ready();
    await (fixture.componentInstance as any).openSource();
    fixture.destroy();
    expect(first['live']['closeSource']).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
    const second = setup({ selection: SAVED_CAMERA });
    fixture = await ready();
    await (fixture.componentInstance as any).startRecording();
    fixture.destroy();
    expect(second['live']['closeSource']).not.toHaveBeenCalled();
  });
});
