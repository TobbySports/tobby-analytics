import { mediaTimeAt, type SequencePause } from './playback/pauses';
import { Injectable, computed, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { writeInOrder } from '../utils/ordered-writes';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { TrackRoleColors } from '../constants/tracking-data.constants';
import { joinPath } from '../libs/path';
import type { TimelineMedia } from '../models/database/media.model';
import { messageOf } from '../utils/describe-error';
import { LatestRead } from '../utils/latest-read';
import { OpenCopies, mediaIdOf } from '../utils/open-copies';
import { ResultHolds } from '../utils/result-holds';
import { getAbsolutePath } from '../utils/workspace.utils';
import { FieldTrackingService } from './field-tracking.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { addPlayer, applyFollow, emptyTrackingFile, setPlayerBox, type PlayerFollowFile } from './player-follow-merge';
import { keepPlayerNumbers, mergeSegment, SegmentOverlapMs } from './player-tracking-merge';
import type { VideoImages } from './rendering/binary-data/video-images';
import type { PlayerTrackBox, PlayerTrackSource } from './rendering/tracking/player-tracks.overlay';

/**
 * Tracking de clip completo (el ATD de Metrica, automated-tracking-data.service):
 * sigue a todos los jugadores del clip abierto ±10 s, en segundo plano, con el
 * motor de Rust (`player_tracking_start`). Un resultado por media, guardado en
 * `<carpeta del proyecto>/tracking/<media>.jugadores.json`; procesar otra vez lo
 * reemplaza, pero cada jugador conserva su número: los dibujos lo siguen por él.
 */

export type TrackRole = 'team0' | 'team1' | 'referee' | 'other';

interface BoxPx { x1: number; y1: number; x2: number; y2: number }

/** Formato que escribe Rust (`PlayerTrackingFile` con su `TrackSet`). */
export interface PlayerTrackingFile {
  version: number;
  videoPath: string;
  requestedStartMs: number;
  requestedEndMs: number;
  segmentStartMs: number;
  device: string;
  gpuRejected: string | null;
  mosaicFrames: number;
  seconds: number;
  tracks: {
    fps: number;
    width: number;
    height: number;
    tracks: { id: number; role: TrackRole; frames: { frame: number; bbox: BoxPx; interpolated: boolean }[]; review: number[]; name?: string }[];
    stats: { tracks: number; team0: number; team1: number; referees: number; others: number; sceneCuts: number; doubtfulLinks: number };
  };
  /** Correcciones hechas a mano en Tobby (qué y cuándo). */
  corrections?: { what: string; when: string }[];
}

export type TrackingJobStatus = 'running' | 'finished' | 'canceled' | 'error';

export interface TrackingJob {
  status: TrackingJobStatus;
  /** 0..1 */
  progress: number;
  message: string | null;
}

/** Seguimiento de jugadores elegidos (Tracking de Jugadores) en curso. */
export interface FollowJob {
  status: TrackingJobStatus;
  /** Dibujo cuyos jugadores se siguen (se alarga al terminar). */
  itemId: string | null;
  trackIds: readonly number[];
  startSeconds: number;
  endSeconds: number;
  /** Segundo del archivo alcanzado. */
  seconds: number;
  message: string | null;
}

/** Cómo terminó el último seguimiento: la interfaz alarga el dibujo, salta y avisa. */
export interface FollowSummary {
  mediaId: string;
  itemId: string | null;
  trackIds: readonly number[];
  startSeconds: number;
  /** Último segundo con caja de algún jugador. */
  reachedSeconds: number;
  /** Primer segundo en que se perdió o dudó de alguien (o `reachedSeconds`). */
  stopSeconds: number;
  stops: PlayerFollowFile['stops'];
  canceled: boolean;
}

interface FollowEvent {
  id: string;
  status: TrackingJobStatus;
  seconds: number;
  message: string | null;
  outputPath: string;
}

interface TrackingEvent {
  id: string;
  status: TrackingJobStatus;
  progress: number;
  message: string | null;
  outputPath: string;
}

/** Lo que cambió al volver a detectar: los jugadores de antes que ya no aparecen. */
export interface DetectionSummary {
  mediaId: string;
  lost: readonly number[];
}

/** Un track listo para consultar rápido por tiempo. */
interface IndexedTrack {
  id: number;
  role: TrackRole;
  name: string;
  first: number;
  last: number;
  /** Cuadro -> índice en `boxes` (o -1 si no hay caja en ese cuadro). */
  index: Int32Array;
  boxes: Float32Array;
  interpolated: Uint8Array;
  review: readonly number[];
}

interface LoadedTracking {
  file: PlayerTrackingFile;
  tracks: IndexedTrack[];
  byId: Map<number, IndexedTrack>;
}

const EventName = 'player-tracking';
const FollowEventName = 'player-follow';
/** Como `_MIN_FRAMES_DIFF` de la referencia: con menos cuadros hasta el final no se sigue. */
const MinFollowFrames = 10;
const MarginMs = 10_000;
/** Tracking por tramo: tanto antes y después del momento actual. */
export const SegmentHalfMs = 10_000;
const HintStorageKey = 'tobby.playerTrackingHint';
const MaxUndo = 30;
/**
 * Tope de memoria del deshacer (caracteres; en JS ocupan ~2 bytes): con un tracking
 * grande, 30 copias completas del archivo podían ser GB. Siempre queda el último paso.
 */
const MaxUndoChars = 24 * 1024 * 1024;

export const TrackRoleNames: Readonly<Record<TrackRole, string>> = { team0: 'Equipo 1', team1: 'Equipo 2', referee: 'Árbitro', other: 'Otro' };

@Injectable({ providedIn: 'root' })
export class AutomatedTrackingDataService implements PlayerTrackSource {
  private readonly _field = inject(FieldTrackingService);
  private readonly _jobs = signal<ReadonlyMap<string, TrackingJob>>(new Map());
  private readonly _results = signal<ReadonlyMap<string, LoadedTracking>>(new Map());
  private readonly _showHint = signal(readHint());
  private _listening: Promise<UnlistenFn> | null = null;
  /** Medias a recargar al terminar su proceso. */
  private readonly _pending = new Map<string, WorkspaceTimeline>();
  /** Medias cuyo proceso en curso es un tramo (se suma al resultado al terminar). */
  private readonly _segments = new Set<string>();
  private readonly _copies = new OpenCopies();
  private readonly _reads = new LatestRead<PlayerTrackingFile>((key) => this.result(key));
  /** Los paneles y la exportación que usan cada resultado; un proceso en curso también lo necesita al terminar. */
  private readonly _holds = new ResultHolds((id) => this._dropResults(id), (id) => [...this._pending.keys(), ...this._followPending.keys()].some((key) => mediaIdOf(key) === id));
  /** Estados anteriores de cada resultado, para deshacer correcciones. */
  private readonly _undo = new Map<string, string[]>();
  private readonly _applying = new Map<string, Promise<void>>();
  private readonly _merging = new Map<string, Promise<boolean>>();
  private readonly _selected = signal<number | null>(null);
  private readonly _anchored = signal<ReadonlySet<number>>(new Set());
  private readonly _follows = signal<ReadonlyMap<string, FollowJob>>(new Map());
  private readonly _lastFollow = signal<FollowSummary | null>(null);
  private _followListening: Promise<UnlistenFn> | null = null;
  private readonly _followPending = new Map<string, WorkspaceTimeline>();
  /** Seguimientos en curso (Tracking de Jugadores), por media. */
  readonly follows = this._follows.asReadonly();
  /** El último seguimiento que terminó (para alargar el dibujo, saltar y avisar). */
  readonly lastFollow = this._lastFollow.asReadonly();
  private readonly _lastDetection = signal<DetectionSummary | null>(null);
  /** La última vez que se volvió a detectar un clip que ya tenía jugadores. */
  readonly lastDetection = this._lastDetection.asReadonly();

  /** Seguimientos en curso o recién terminados, por media. */
  readonly jobs = this._jobs.asReadonly();
  /** Resultados cargados, por media. */
  readonly results = computed(() => this._results());
  /** «Mostrar Indicación de Tracking de Jugadores». */
  readonly showHint = this._showHint.asReadonly();

  /** Mantiene cargado el resultado de ese media hasta llamar a lo que devuelve. */
  hold(mediaId: string | null | undefined): () => void {
    return this._holds.hold(mediaId);
  }

  setShowHint(show: boolean): void {
    this._showHint.set(show);
    try { localStorage.setItem(HintStorageKey, show ? '1' : '0'); } catch { /* sin almacenamiento */ }
  }

  /** Jugador elegido para corregir (se resalta en blanco sobre el video). */
  selectedTrack(): number | null {
    return this._selected();
  }

  select(trackId: number | null): void {
    this._selected.set(trackId);
  }

  /** Jugadores del dibujo que se está anclando (se resaltan en blanco). */
  anchoredTracks(): ReadonlySet<number> {
    return this._anchored();
  }

  setAnchoredTracks(ids: readonly (string | number)[]): void {
    const next = new Set(ids.map(Number).filter(Number.isFinite));
    const current = this._anchored();
    if (next.size === current.size && [...next].every((v) => current.has(v))) return;
    this._anchored.set(next);
  }

  /** Datos de un jugador del resultado cargado. */
  track(mediaId: string | null | undefined, trackId: number): PlayerTrackingFile['tracks']['tracks'][number] | null {
    return this.result(mediaId)?.tracks.tracks.find((t) => t.id === trackId) ?? null;
  }

  /** Cuadro del tramo (a los fps del resultado) en ese segundo del archivo de video. */
  frameAt(mediaId: string | null | undefined, mediaSeconds: number): number | null {
    const file = this.result(mediaId);
    return file ? Math.round(((mediaSeconds * 1000 - file.segmentStartMs) / 1000) * file.tracks.fps) : null;
  }

  canUndo(mediaId: string | null | undefined): boolean {
    return !!mediaId && (this._undo.get(this._copies.resolve(mediaId))?.length ?? 0) > 0;
  }

  // ---------- correcciones (cada una se guarda en el archivo y se puede deshacer) ----------

  setRole(target: WorkspaceTimeline, trackId: number, role: TrackRole): Promise<void> {
    return this._edit(target, `Jugador ${trackId}: ${TrackRoleNames[role]}`, (file) => {
      const t = file.tracks.tracks.find((x) => x.id === trackId);
      if (t) t.role = role;
    });
  }

  rename(target: WorkspaceTimeline, trackId: number, name: string): Promise<void> {
    return this._edit(target, `Jugador ${trackId}: nombre «${name}»`, (file) => {
      const t = file.tracks.tracks.find((x) => x.id === trackId);
      if (t) t.name = name.trim() || undefined;
    });
  }

  /** Parte el jugador en ese segundo: desde ahí es otro número (el número pasó a otra persona). Devuelve el número nuevo. */
  async split(target: WorkspaceTimeline, trackId: number, mediaSeconds: number): Promise<number> {
    const media = target.timeline.medias[0];
    const at = this.frameAt(media?.id, mediaSeconds);
    let created = 0;
    await this._edit(target, `Jugador ${trackId} partido`, (file) => {
      const t = file.tracks.tracks.find((x) => x.id === trackId);
      if (!t || at === null) throw new Error('No hay jugador para partir');
      const k = t.frames.findIndex((f) => f.frame >= at);
      if (k <= 0) throw new Error('Ponte dentro del jugador, después de su primer cuadro');
      created = Math.max(...file.tracks.tracks.map((x) => x.id)) + 1;
      file.tracks.tracks.push({ id: created, role: t.role, frames: t.frames.splice(k), review: t.review.filter((r) => r >= at) });
      t.review = t.review.filter((r) => r < at);
    });
    return created;
  }

  /** Une `otherId` dentro de `keepId` (el mismo jugador quedó con dos números). Donde coinciden se queda la caja de `keepId`. */
  merge(target: WorkspaceTimeline, keepId: number, otherId: number): Promise<void> {
    return this._edit(target, `Jugador ${otherId} unido al ${keepId}`, (file) => {
      const keep = file.tracks.tracks.find((x) => x.id === keepId);
      const other = file.tracks.tracks.find((x) => x.id === otherId);
      if (!keep || !other || keep === other) throw new Error('Número de jugador no válido');
      const byFrame = new Map(keep.frames.map((f) => [f.frame, f]));
      for (const f of other.frames) if (!byFrame.has(f.frame)) byFrame.set(f.frame, f);
      keep.frames = [...byFrame.values()].sort((a, b) => a.frame - b.frame);
      keep.review = [...keep.review, ...other.review].sort((a, b) => a - b);
      keep.name ??= other.name;
      file.tracks.tracks = file.tracks.tracks.filter((x) => x !== other);
    });
  }

  removeTrack(target: WorkspaceTimeline, trackId: number): Promise<void> {
    if (this._selected() === trackId) this._selected.set(null);
    return this._edit(target, `Jugador ${trackId} borrado`, (file) => {
      file.tracks.tracks = file.tracks.tracks.filter((x) => x.id !== trackId);
    });
  }

  /** Quita las marcas «revisar» del jugador cerca de ese segundo (la unión estaba bien). */
  confirmReview(target: WorkspaceTimeline, trackId: number, mediaSeconds: number): Promise<void> {
    const media = target.timeline.medias[0];
    const at = this.frameAt(media?.id, mediaSeconds) ?? 0;
    return this._edit(target, `Jugador ${trackId}: unión confirmada`, (file) => {
      const t = file.tracks.tracks.find((x) => x.id === trackId);
      const near = (file.tracks.fps || 12.5) * 1.5;
      if (t) t.review = t.review.filter((r) => Math.abs(r - at) > near);
    });
  }

  /** Hay una marca «revisar» de ese jugador cerca de ese segundo. */
  hasReviewNear(mediaId: string | null | undefined, trackId: number, mediaSeconds: number): boolean {
    const file = this.result(mediaId);
    const t = this.track(mediaId, trackId);
    const at = this.frameAt(mediaId, mediaSeconds);
    if (!file || !t || at === null) return false;
    return t.review.some((r) => Math.abs(r - at) <= (file.tracks.fps || 12.5) * 1.5);
  }

  /** Deshace la última corrección del media. */
  undo(target: WorkspaceTimeline): Promise<void> {
    return this._inTurn(target, () => this._undoNow(target));
  }

  private async _undoNow(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    const stack = media ? this._undo.get(this._key(target, media)) : undefined;
    const previous = stack?.pop();
    if (!media || !previous) return;
    const file = JSON.parse(previous) as PlayerTrackingFile;
    await writeInOrder('write_text_file', { path: this.trackingPath(target, media), content: previous });
    this._setEdited(this._key(target, media), file);
  }

  /** Las correcciones de un video van de a una: cada una parte de lo que dejó la anterior. */
  private readonly _turns = new Map<string, Promise<unknown>>();

  private _inTurn(target: WorkspaceTimeline, job: () => Promise<void>): Promise<void> {
    const media = target.timeline.medias[0];
    if (!media) return job();
    const key = this._key(target, media);
    const turn = (this._turns.get(key) ?? Promise.resolve()).then(job);
    const settled = turn.catch(() => undefined).finally(() => { if (this._turns.get(key) === settled) this._turns.delete(key); });
    this._turns.set(key, settled);
    return turn;
  }

  private _edit(target: WorkspaceTimeline, what: string, change: (file: PlayerTrackingFile) => void, create?: { width: number; height: number }): Promise<void> {
    return this._inTurn(target, () => this._editNow(target, what, change, create));
  }

  private async _editNow(target: WorkspaceTimeline, what: string, change: (file: PlayerTrackingFile) => void, create?: { width: number; height: number }): Promise<void> {
    const media = target.timeline.medias[0];
    const loaded = media ? this._results().get(this._key(target, media)) : undefined;
    const range = this.mediaRange(target);
    if (!media || (!loaded && !(create && range))) throw new Error('Este video no tiene tracking de jugadores');
    this._copies.openFirst(target.workspace.folderPath, media.id);
    // Sin tracking de clip completo: un resultado vacío al que se agregan los jugadores elegidos.
    const before = loaded ? JSON.stringify(loaded.file) : null;
    const file = before
      ? (JSON.parse(before) as PlayerTrackingFile)
      : emptyTrackingFile(getAbsolutePath(target.workspace, media.video), range!.startMs, range!.endMs, create!.width, create!.height);
    change(file);
    file.corrections = [...(file.corrections ?? []), { what, when: new Date().toISOString() }];
    recomputeStats(file);
    await writeInOrder('write_text_file', { path: this.trackingPath(target, media), content: JSON.stringify(file) });
    if (before) this._pushUndo(this._key(target, media), before);
    this._setEdited(this._key(target, media), file);
  }

  private _key(target: WorkspaceTimeline, media: TimelineMedia): string {
    return this._copies.key(target.workspace.folderPath, media.id);
  }

  /**
   * Lo corregido vale más que cualquier lectura en curso: si llegara una vieja, la siguiente
   * corrección se guardaría sobre ella y se perdería esta.
   */
  private _setEdited(key: string, file: PlayerTrackingFile): void {
    this._reads.discard(key);
    this._setResult(key, loadedOf(file));
  }

  /** Nadie usa ese video: se suelta el resultado de todas sus copias. */
  private _dropResults(mediaId: string): void {
    for (const key of this._results().keys()) if (mediaIdOf(key) === mediaId) this._setResult(key, null);
  }

  /** Los jugadores de esa copia del proyecto, aunque la abierta sea otra (para exportar). */
  sourceOf(target: WorkspaceTimeline): PlayerTrackSource {
    const key = (mediaId: string) => this._copies.key(target.workspace.folderPath, mediaId);
    return {
      boxesAt: (id, seconds) => this.boxesAt(key(id), seconds),
      boxOf: (id, seconds, trackId) => this.boxOf(key(id), seconds, trackId),
      playerName: (id, trackId) => this.playerName(id && key(id), trackId),
      players: (id) => this.players(id && key(id)),
    };
  }

  /** Carga los jugadores de esa copia si faltan, sin cambiar cuál es la abierta. */
  async ensure(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    if (media && !this.result(this._key(target, media))) await this._load(target);
  }

  private _pushUndo(mediaId: string, before: string): void {
    const stack = this._undo.get(mediaId) ?? [];
    stack.push(before);
    if (stack.length > MaxUndo) stack.shift();
    let chars = stack.reduce((sum, item) => sum + item.length, 0);
    while (stack.length > 1 && chars > MaxUndoChars) chars -= stack.shift()!.length;
    this._undo.set(mediaId, stack);
  }

  toggleHint(): void {
    this.setShowHint(!this._showHint());
  }

  job(mediaId: string | null | undefined): TrackingJob | null {
    return mediaId ? (this._jobs().get(this._copies.resolve(mediaId)) ?? null) : null;
  }

  result(mediaId: string | null | undefined): PlayerTrackingFile | null {
    return mediaId ? (this._results().get(this._copies.resolve(mediaId))?.file ?? null) : null;
  }

  isRunning(mediaId: string | null | undefined): boolean {
    return this.job(mediaId)?.status === 'running';
  }

  /** Archivo donde Rust deja un tramo antes de sumarlo al resultado del media. */
  segmentPath(target: WorkspaceTimeline, media: TimelineMedia): string {
    return joinPath(joinPath(target.workspace.folderPath, 'tracking'), `${media.id}.tramo.json`);
  }

  /**
   * Segundo del archivo de video en ese momento de la secuencia (como `mediaRange`). Con
   * `pauses`, descuenta las pausas de la secuencia (en ellas el video queda quieto).
   */
  mediaSecondsAt(target: WorkspaceTimeline, timelineMs: number, pauses: readonly SequencePause[] = []): number {
    return (mediaTimeAt(timelineMs, pauses) + (target.timeline.medias[0]?.video.fromTime ?? 0)) / 1000;
  }

  /** Tramo de ±10 s alrededor de ese segundo del video, dentro del clip. */
  segmentRange(target: WorkspaceTimeline, mediaSeconds: number): { startMs: number; endMs: number } | null {
    const clip = this.mediaRange(target);
    if (!clip) return null;
    const at = Math.min(Math.max(mediaSeconds * 1000, clip.startMs), clip.endMs);
    const startMs = Math.max(clip.startMs, at - SegmentHalfMs);
    const endMs = Math.min(clip.endMs, at + SegmentHalfMs);
    return endMs - startMs >= 1000 ? { startMs, endMs } : null;
  }

  /**
   * Procesa solo ±10 s alrededor de ese segundo (Procesar tramo aquí), sin esperar el clip
   * entero. El resultado se suma al del video: reemplaza esos cuadros y conserva el resto.
   */
  async startSegment(target: WorkspaceTimeline, mediaSeconds: number): Promise<void> {
    const media = target.timeline.medias[0];
    const range = this.segmentRange(target, mediaSeconds);
    if (!media || !range) throw new Error('La secuencia no tiene video');
    this._copies.openFirst(target.workspace.folderPath, media.id);
    if (this.isRunning(this._key(target, media))) return;
    await this._listen();
    this._pending.set(this._key(target, media), target);
    this._segments.add(this._key(target, media));
    this._setJob(this._key(target, media), { status: 'running', progress: 0, message: null });
    try {
      await invoke('player_tracking_start', {
        request: {
          id: this._key(target, media),
          videoPath: getAbsolutePath(target.workspace, media.video),
          startMs: range.startMs,
          endMs: range.endMs,
          // Un poco más a cada lado: ahí se empareja con el resultado anterior.
          marginMs: SegmentOverlapMs,
          outputPath: this.segmentPath(target, media),
        },
      });
    } catch (error) {
      this._pending.delete(this._key(target, media));
      this._segments.delete(this._key(target, media));
      this._setJob(this._key(target, media), { status: 'error', progress: 0, message: String(error) });
      throw error;
    }
  }

  /** Suma al resultado un tramo que quedó escrito (al terminar, o al abrir si se recargó la ventana). */
  private _mergePendingSegment(target: WorkspaceTimeline, media: TimelineMedia): Promise<boolean> {
    const key = this._key(target, media);
    const running = this._merging.get(key);
    if (running) return running;
    const work = this._mergeSegment(target, media).finally(() => this._merging.delete(key));
    this._merging.set(key, work);
    return work;
  }

  private async _mergeSegment(target: WorkspaceTimeline, media: TimelineMedia): Promise<boolean> {
    const segmentPath = this.segmentPath(target, media);
    if (!(await invoke<boolean>('path_exists', { path: segmentPath }).catch(() => false))) return false;
    const segment = JSON.parse(await invoke<string>('read_text_file', { path: segmentPath })) as PlayerTrackingFile;
    const path = this.trackingPath(target, media);
    const base = (await invoke<boolean>('path_exists', { path }).catch(() => false))
      ? (JSON.parse(await invoke<string>('read_text_file', { path })) as PlayerTrackingFile)
      : null;
    if (base) this._pushUndo(this._key(target, media), JSON.stringify(base));
    const merged = mergeSegment(base, segment);
    recomputeStats(merged);
    await writeInOrder('write_text_file', { path, content: JSON.stringify(merged) });
    await invoke('remove_path', { path: segmentPath }).catch(() => undefined);
    return true;
  }

  /** Archivo donde Rust deja una detección completa antes de darle los números de la anterior. */
  detectedPath(target: WorkspaceTimeline, media: TimelineMedia): string {
    return joinPath(joinPath(target.workspace.folderPath, 'tracking'), `${media.id}.nuevo.json`);
  }

  /** Reemplaza el resultado por la detección completa que quedó escrita (al terminar, o al abrir si se recargó la ventana). */
  private _applyDetected(target: WorkspaceTimeline, media: TimelineMedia): Promise<void> {
    // Varios paneles cargan a la vez: el segundo espera al primero en vez de emparejar contra lo ya cambiado.
    const running = this._applying.get(this._key(target, media));
    if (running) return running;
    const work = this._replaceWithDetected(target, media).finally(() => this._applying.delete(this._key(target, media)));
    this._applying.set(this._key(target, media), work);
    return work;
  }

  private async _replaceWithDetected(target: WorkspaceTimeline, media: TimelineMedia): Promise<void> {
    const detectedPath = this.detectedPath(target, media);
    if (!(await invoke<boolean>('path_exists', { path: detectedPath }).catch(() => false))) return;
    const detected = JSON.parse(await invoke<string>('read_text_file', { path: detectedPath })) as PlayerTrackingFile;
    const path = this.trackingPath(target, media);
    const previous = (await invoke<boolean>('path_exists', { path }).catch(() => false)) ? await invoke<string>('read_text_file', { path }) : null;
    let before: PlayerTrackingFile | null = null;
    // Un resultado anterior dañado no impide usar el nuevo.
    try { before = previous ? (JSON.parse(previous) as PlayerTrackingFile) : null; } catch { before = null; }
    const { file, lost } = before ? keepPlayerNumbers(before, detected) : { file: detected, lost: [] };
    await writeInOrder('write_text_file', { path, content: JSON.stringify(file) });
    await invoke('remove_path', { path: detectedPath }).catch(() => undefined);
    if (!before) return;
    this._pushUndo(this._key(target, media), previous!);
    // El aviso habla de los dibujos de la copia abierta.
    if (this._copies.isOpen(this._key(target, media))) this._lastDetection.set({ mediaId: media.id, lost });
  }

  /** Archivo del resultado de un media. */
  trackingPath(target: WorkspaceTimeline, media: TimelineMedia): string {
    return joinPath(joinPath(target.workspace.folderPath, 'tracking'), `${media.id}.jugadores.json`);
  }

  /** Tramo del clip en el archivo de video (ms), como `_getFramesRange` de la referencia. */
  mediaRange(target: WorkspaceTimeline): { startMs: number; endMs: number } | null {
    const timeline = target.timeline;
    const media = timeline.medias[0];
    if (!media) return null;
    const from = media.video.fromTime ?? 0;
    const startMs = Math.max(0, timeline.start + (timeline.startOffset ?? 0) + from);
    const endMs = Math.max(startMs + 1, timeline.end - (timeline.endOffset ?? 0) + from);
    return { startMs, endMs };
  }

  /** Procesa el clip abierto (Procesar tracking de clip completo). */
  async start(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    const range = this.mediaRange(target);
    if (!media || !range) throw new Error('La secuencia no tiene video');
    this._copies.openFirst(target.workspace.folderPath, media.id);
    if (this.isRunning(this._key(target, media))) return;
    await this._listen();
    this._pending.set(this._key(target, media), target);
    this._setJob(this._key(target, media), { status: 'running', progress: 0, message: null });
    try {
      await invoke('player_tracking_start', {
        request: {
          id: this._key(target, media),
          videoPath: getAbsolutePath(target.workspace, media.video),
          startMs: range.startMs,
          endMs: range.endMs,
          marginMs: MarginMs,
          outputPath: this.detectedPath(target, media),
        },
      });
    } catch (error) {
      this._pending.delete(this._key(target, media));
      this._setJob(this._key(target, media), { status: 'error', progress: 0, message: String(error) });
      throw error;
    }
  }

  async cancel(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    if (media) await invoke('player_tracking_cancel', { id: this._key(target, media) });
  }

  /** Carga el resultado guardado del media (si existe). Es el de la copia que se está usando. */
  async load(target: WorkspaceTimeline): Promise<PlayerTrackingFile | null> {
    this._open(target);
    return this._load(target);
  }

  private _open(target: WorkspaceTimeline): void {
    const media = target.timeline.medias[0];
    if (media) this._copies.open(target.workspace.folderPath, media.id);
  }

  private async _load(target: WorkspaceTimeline): Promise<PlayerTrackingFile | null> {
    const media = target.timeline.medias[0];
    if (!media) return null;
    const path = this.trackingPath(target, media);
    const key = this._key(target, media);
    return this._reads.run(key, async () => {
      await this._resume(target, key, path);
      if (!this.isRunning(key)) {
        await this._applyDetected(target, media).catch((error) => this._reportUnsaved(key, 'Se detectaron los jugadores, pero no se pudo guardar el resultado', error));
        await this._mergePendingSegment(target, media).catch((error) => this._reportUnsaved(key, 'Se detectó el tramo, pero no se pudo sumar al resultado', error));
      }
      if (!this.isFollowing(key)) await this._mergePendingFollow(target, media).catch((error) => this._reportUnsaved(key, 'Se siguió a los jugadores, pero no se pudo sumar al resultado', error));
      const exists = await invoke<boolean>('path_exists', { path }).catch(() => false);
      return exists ? (JSON.parse(await invoke<string>('read_text_file', { path })) as PlayerTrackingFile) : null;
    }, (file) => this._setResult(key, file && loadedOf(file)));
  }

  /**
   * Retoma el estado tras recargar la ventana: si el proceso sigue en Rust, vuelve a
   * escuchar su progreso; si falló, muestra el error (de esta sesión o el que quedó escrito).
   */
  private async _resume(target: WorkspaceTimeline, mediaId: string, path: string): Promise<void> {
    if (this._jobs().get(mediaId)?.status === 'running') return;
    const last = await invoke<TrackingEvent | null>('player_tracking_status', { id: mediaId }).catch(() => null);
    if (last?.status === 'running') {
      await this._listen();
      this._pending.set(mediaId, target);
      this._setJob(mediaId, { status: 'running', progress: last.progress, message: null });
      return;
    }
    if (last && last.status !== 'finished') {
      this._setJob(mediaId, { status: last.status, progress: last.progress, message: last.message });
      return;
    }
    const media = target.timeline.medias[0];
    // El último es el de las versiones que escribían directo sobre el resultado.
    for (const source of [...(media ? [this.segmentPath(target, media), this.detectedPath(target, media)] : []), path]) {
      const errorPath = `${source}.error.txt`;
      if (!(await invoke<boolean>('path_exists', { path: errorPath }).catch(() => false))) continue;
      const message = await invoke<string>('read_text_file', { path: errorPath }).catch(() => 'error desconocido');
      this._setJob(mediaId, { status: 'error', progress: 0, message });
      return;
    }
  }

  /** Borra el tracking de jugadores del media (Borrar tracking de jugadores). */
  async remove(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    if (!media) return;
    const key = this._key(target, media);
    if (this.isRunning(key) || this.isFollowing(key)) throw new Error('No se pudieron borrar los jugadores: todavía se están detectando. Cancélalo antes');
    this._reads.discard(key);
    // Si justo se estaba sumando un resultado, lo escribiría después de borrar.
    await Promise.allSettled([this._applying.get(key), this._merging.get(key)]);
    // Primero lo que quedó sin sumar (si no, los jugadores reaparecerían al abrir) y al final el
    // resultado: si algo falla, los jugadores siguen en pantalla y en el disco.
    const files = [this.segmentPath(target, media), this.detectedPath(target, media), this.followPath(target, media), this.trackingPath(target, media)];
    // También los errores guardados: si no, el de antes volvería a salir al abrir.
    for (const path of [...files.map((file) => `${file}.error.txt`), ...files]) {
      await invoke('remove_path', { path }).catch((error) => { throw new Error(`No se pudieron borrar los jugadores: ${messageOf(error)}`); });
    }
    this._reads.discard(key);
    this._setResult(this._key(target, media), null);
    const jobs = new Map(this._jobs());
    jobs.delete(this._key(target, media));
    this._jobs.set(jobs);
  }

  /** Cajas de los jugadores en ese segundo del archivo de video (interpoladas entre cuadros). */
  boxesAt(mediaId: string, mediaSeconds: number): readonly PlayerTrackBox[] {
    const loaded = this._results().get(this._copies.resolve(mediaId));
    if (!loaded) return [];
    const images = this._imagesOf(mediaId);
    const out: PlayerTrackBox[] = [];
    for (const t of loaded.tracks) {
      const box = trackBoxAt(loaded.file, t, mediaSeconds, images);
      if (box) out.push(box);
    }
    return out;
  }

  /** Caja de un jugador en ese segundo (los dibujos con «Tracking de Jugadores» la siguen). */
  boxOf(mediaId: string, mediaSeconds: number, trackId: number): PlayerTrackBox | null {
    const loaded = this._results().get(this._copies.resolve(mediaId));
    const t = loaded?.byId.get(trackId);
    return loaded && t ? trackBoxAt(loaded.file, t, mediaSeconds, this._imagesOf(mediaId)) : null;
  }

  /** Las cajas y la cancha avanzan con las mismas imágenes: si no, los pies patinan sobre el césped. */
  private _imagesOf(mediaId: string): VideoImages | null {
    return this._field.player(mediaId)?.images ?? null;
  }

  /** Color del equipo de cada uno de esos jugadores (los que ya no existen no cuentan). */
  teamColors(mediaId: string | null | undefined, trackIds: readonly string[]): string[] {
    const tracks = this.result(mediaId)?.tracks.tracks ?? [];
    return trackIds.flatMap((id) => tracks.filter((track) => String(track.id) === id).map((track) => TrackRoleColors[track.role]));
  }

  /** Jugadores del resultado, para elegir a quién anclar un dibujo. */
  players(mediaId: string | null | undefined): { id: number; label: string; role: TrackRole }[] {
    const loaded = mediaId ? this._results().get(this._copies.resolve(mediaId)) : undefined;
    if (!loaded) return [];
    return loaded.tracks
      .map((t) => ({ id: t.id, role: t.role, label: `${t.name ? `${t.id} · ${t.name}` : `Jugador ${t.id}`} (${TrackRoleNames[t.role]})` }))
      .sort((a, b) => a.id - b.id);
  }

  /** Nombre que muestran los textos (%name.track-N%): el nombre o dorsal, o «Jugador N». */
  playerName(mediaId: string | null | undefined, trackId: number): string | null {
    const t = mediaId ? this._results().get(this._copies.resolve(mediaId))?.byId.get(trackId) : undefined;
    return t ? (t.name || `Jugador ${t.id}`) : null;
  }

  // ── Tracking de Jugadores (elegidos con clics, seguidos desde el cuadro actual) ──

  followJob(mediaId: string | null | undefined): FollowJob | null {
    return mediaId ? (this._follows().get(this._copies.resolve(mediaId)) ?? null) : null;
  }

  isFollowing(mediaId: string | null | undefined): boolean {
    return this.followJob(mediaId)?.status === 'running';
  }

  /** Segundo del archivo ajustado al cuadro más cercano del resultado (las cajas son exactas ahí). */
  private _onGrid(file: PlayerTrackingFile | null, mediaSeconds: number): number {
    if (!file) return mediaSeconds;
    const fps = file.tracks.fps;
    const k = Math.round(((mediaSeconds * 1000 - file.segmentStartMs) / 1000) * fps);
    return file.segmentStartMs / 1000 + k / fps;
  }

  private _snap(target: WorkspaceTimeline, media: TimelineMedia, seconds: number, u: number, v: number) {
    return invoke<{ bbox: BoxPx | null; width: number; height: number }>('player_follow_snap', {
      request: { videoPath: getAbsolutePath(target.workspace, media.video), seconds, u, v },
    });
  }

  /**
   * Crea un jugador donde se hizo clic (u, v: 0..1 de la imagen), con la caja de la persona
   * detectada ahí o, si no hay ninguna, una caja chica con los pies en el clic.
   * Devuelve su número y si se encontró a alguien.
   */
  async addPlayerAt(target: WorkspaceTimeline, mediaSeconds: number, u: number, v: number): Promise<{ id: number; detected: boolean }> {
    const media = target.timeline.medias[0];
    if (!media) throw new Error('La secuencia no tiene video');
    const seconds = this._onGrid(this.result(this._key(target, media)), mediaSeconds);
    const snap = await this._snap(target, media, seconds, u, v);
    const { width, height } = snap;
    const bbox = snap.bbox ?? { x1: (u - 0.01) * width, y1: (v - 0.07) * height, x2: (u + 0.01) * width, y2: v * height };
    let id = 0;
    await this._edit(target, 'Nuevo jugador', (file) => { id = addPlayer(file, seconds, bbox); }, { width, height });
    return { id, detected: !!snap.bbox };
  }

  /** Pone a un jugador donde se hizo clic en este cuadro (corregir antes de seguir otra vez). */
  async movePlayerTo(target: WorkspaceTimeline, trackId: number, mediaSeconds: number, u: number, v: number): Promise<boolean> {
    const media = target.timeline.medias[0];
    const file = this.result(media?.id);
    if (!media || !file) throw new Error('Este video no tiene tracking de jugadores');
    const seconds = this._onGrid(file, mediaSeconds);
    const snap = await this._snap(target, media, seconds, u, v);
    // Sin detección: la caja del tamaño que tenía (o una chica) con los pies en el clic.
    const old = this.boxOf(this._key(target, media), seconds, trackId);
    const w = (old ? old.u2 - old.u1 : 0.02) * snap.width;
    const h = (old ? old.v2 - old.v1 : 0.07) * snap.height;
    const [x, y] = [u * snap.width, v * snap.height];
    const bbox = snap.bbox ?? { x1: x - w / 2, y1: y - h, x2: x + w / 2, y2: y };
    await this._edit(target, `Mover jugador ${trackId}`, (f) => setPlayerBox(f, trackId, seconds, bbox));
    return !!snap.bbox;
  }

  /**
   * Sigue a esos jugadores desde ese segundo hasta el final del clip (Iniciar tracking
   * automático de jugadores). Solo a los que tienen caja en ese cuadro; devuelve los demás.
   */
  async startFollow(target: WorkspaceTimeline, trackIds: readonly number[], mediaSeconds: number, itemId: string | null = null): Promise<{ skipped: number[] }> {
    const media = target.timeline.medias[0];
    const range = this.mediaRange(target);
    const file = this.result(media?.id);
    if (!media || !range || !file) throw new Error('Elige jugadores con un clic sobre el video');
    if (this.isFollowing(this._key(target, media)) || this.isRunning(this._key(target, media))) throw new Error('Ya hay un tracking en curso en este video');
    const fps = file.tracks.fps;
    const seconds = this._onGrid(file, mediaSeconds);
    const endSeconds = range.endMs / 1000;
    if ((endSeconds - seconds) * fps < MinFollowFrames) throw new Error('Queda muy poco clip para seguir');
    const targets: { id: number; x1: number; y1: number; x2: number; y2: number }[] = [];
    const skipped: number[] = [];
    const { width: W, height: H } = file.tracks;
    for (const id of trackIds) {
      const b = this.boxOf(this._key(target, media), seconds, id);
      if (!b) {
        skipped.push(id);
        continue;
      }
      targets.push({ id, x1: b.u1 * W, y1: b.v1 * H, x2: b.u2 * W, y2: b.v2 * H });
    }
    if (!targets.length) throw new Error('Ningún jugador del dibujo tiene caja en este cuadro: haz clic sobre ellos en el video');
    await this._listenFollow();
    this._followPending.set(this._key(target, media), target);
    this._setFollow(this._key(target, media), { status: 'running', itemId, trackIds: targets.map((t) => t.id), startSeconds: seconds, endSeconds, seconds, message: null });
    try {
      await invoke('player_follow_start', {
        request: { id: this._key(target, media), videoPath: getAbsolutePath(target.workspace, media.video), startSeconds: seconds, endSeconds, targets, outputPath: this.followPath(target, media) },
      });
    } catch (error) {
      this._followPending.delete(this._key(target, media));
      this._setFollow(this._key(target, media), { status: 'error', itemId, trackIds: [], startSeconds: seconds, endSeconds, seconds, message: String(error) });
      throw error;
    }
    return { skipped };
  }

  /** Detiene el seguimiento; lo seguido hasta ahí se suma igual. */
  async cancelFollow(target: WorkspaceTimeline): Promise<void> {
    const media = target.timeline.medias[0];
    if (media) await invoke('player_follow_cancel', { id: this._key(target, media) });
  }

  /** Archivo donde Rust deja lo seguido antes de sumarlo al resultado. */
  followPath(target: WorkspaceTimeline, media: TimelineMedia): string {
    return joinPath(joinPath(target.workspace.folderPath, 'tracking'), `${media.id}.seguir.json`);
  }

  /**
   * Lo seguido que no llegó a sumarse porque la ventana se recargó. Si Rust sigue en ello, al
   * terminar avisa y se suma como siempre.
   */
  private async _mergePendingFollow(target: WorkspaceTimeline, media: TimelineMedia): Promise<void> {
    const key = this._key(target, media);
    if (!this._followPending.has(key)) {
      this._followPending.set(key, target);
      await this._listenFollow();
    }
    const [path, followPath] = [this.trackingPath(target, media), this.followPath(target, media)];
    if (!(await invoke<boolean>('path_exists', { path: followPath }).catch(() => false))) return;
    if (!(await invoke<boolean>('path_exists', { path }).catch(() => false))) return;
    const before = await invoke<string>('read_text_file', { path });
    const file = JSON.parse(before) as PlayerTrackingFile;
    const follow = JSON.parse(await invoke<string>('read_text_file', { path: followPath })) as PlayerFollowFile;
    applyFollow(file, follow);
    file.corrections = [...(file.corrections ?? []), { what: `Tracking de jugadores ${follow.players.map((p) => p.id).join(', ')}`, when: new Date().toISOString() }];
    recomputeStats(file);
    await writeInOrder('write_text_file', { path, content: JSON.stringify(file) });
    await invoke('remove_path', { path: followPath }).catch(() => undefined);
    this._pushUndo(key, before);
  }

  private _listenFollow(): Promise<UnlistenFn> {
    this._followListening ??= listen<FollowEvent>(FollowEventName, ({ payload }) => void this._onFollowEvent(payload));
    return this._followListening;
  }

  private async _onFollowEvent(event: FollowEvent): Promise<void> {
    let job = this._follows().get(event.id);
    // Empezó antes de recargar la ventana: se retoma con lo que avisa Rust.
    if (!job && this._followPending.has(event.id)) {
      job = { status: 'running', itemId: null, trackIds: [], startSeconds: event.seconds, endSeconds: event.seconds, seconds: event.seconds, message: event.message };
    }
    if (!job || job.status !== 'running') return;
    if (event.status === 'running') {
      this._setFollow(event.id, { ...job, seconds: event.seconds, message: event.message });
      return;
    }
    const target = this._followPending.get(event.id);
    this._followPending.delete(event.id);
    if (event.status === 'error' || !target) {
      this._setFollow(event.id, { ...job, status: 'error', message: event.message ?? 'No se pudo seguir a los jugadores' });
      return;
    }
    try {
      const follow = JSON.parse(await invoke<string>('read_text_file', { path: event.outputPath })) as PlayerFollowFile;
      await this._edit(target, `Tracking de jugadores ${job.trackIds.join(', ')}`, (file) => { applyFollow(file, follow); });
      await invoke('remove_path', { path: event.outputPath }).catch(() => undefined);
      const last = (id: number) => follow.players.find((p) => p.id === id)?.frames.at(-1)?.seconds ?? follow.startSeconds;
      const reached = Math.max(follow.startSeconds, ...follow.players.map((p) => last(p.id)));
      const problems = follow.stops.filter((s) => s.reason === 'perdido' || s.reason === 'duda' || s.reason === 'cambio');
      const stopSeconds = problems.length ? Math.min(...problems.map((s) => s.seconds)) : reached;
      this._setFollow(event.id, { ...job, status: event.status, seconds: reached, message: event.message });
      if (this._copies.isOpen(event.id)) this._lastFollow.set({ mediaId: mediaIdOf(event.id), itemId: job.itemId, trackIds: job.trackIds, startSeconds: follow.startSeconds, reachedSeconds: reached, stopSeconds, stops: follow.stops, canceled: event.status === 'canceled' });
    } catch (error) {
      this._setFollow(event.id, { ...job, status: 'error', message: `No se pudo sumar lo seguido: ${error}` });
    }
  }

  private _setFollow(mediaId: string, job: FollowJob): void {
    const jobs = new Map(this._follows());
    jobs.set(mediaId, job);
    this._follows.set(jobs);
  }

  private _listen(): Promise<UnlistenFn> {
    this._listening ??= listen<TrackingEvent>(EventName, ({ payload }) => void this._onEvent(payload));
    return this._listening;
  }

  private async _onEvent(event: TrackingEvent): Promise<void> {
    this._setJob(event.id, { status: event.status, progress: event.progress, message: event.message });
    if (event.status === 'running') return;
    const target = this._pending.get(event.id);
    this._pending.delete(event.id);
    this._segments.delete(event.id);
    if (event.status === 'finished' && target) {
      try {
        await this._load(target);
        if (!this._showHint()) this.setShowHint(true);
      } catch (error) {
        this._setJob(event.id, { status: 'error', progress: 0, message: `No se pudo leer el resultado: ${error}` });
      }
    }
  }

  /** Lo detectado sigue en su archivo aparte: se vuelve a intentar al cargar. */
  private _reportUnsaved(key: string, what: string, error: unknown): void {
    this._setJob(key, { status: 'error', progress: 0, message: `${what}: ${messageOf(error)}` });
  }

  private _setJob(mediaId: string, job: TrackingJob): void {
    const current = this._jobs().get(mediaId);
    if (current && current.status === job.status && current.progress === job.progress && current.message === job.message) return;
    const jobs = new Map(this._jobs());
    jobs.set(mediaId, job);
    this._jobs.set(jobs);
  }

  private _setResult(mediaId: string, loaded: LoadedTracking | null): void {
    const results = new Map(this._results());
    if (loaded) results.set(mediaId, loaded);
    else results.delete(mediaId);
    this._results.set(results);
  }
}

function readHint(): boolean {
  try { return localStorage.getItem(HintStorageKey) !== '0'; } catch { return true; }
}

/**
 * Caja de un track en ese segundo del video, interpolada entre sus dos cuadros vecinos. Con
 * `images`, según la imagen que se ve: mientras el video repite un cuadro, la caja no avanza.
 */
export function trackBoxAt(file: PlayerTrackingFile, t: IndexedTrack, mediaSeconds: number, images: VideoImages | null = null): PlayerTrackBox | null {
  const fps = file.tracks.fps;
  const f = ((mediaSeconds * 1000 - file.segmentStartMs) / 1000) * fps;
  if (f < t.first || f > t.last) return null;
  const a = Math.floor(f);
  const ia = t.index[a - t.first] ?? -1;
  if (ia < 0) return null;
  const ib = a + 1 <= t.last ? (t.index[a + 1 - t.first] ?? -1) : -1;
  const timeOf = (frame: number) => file.segmentStartMs + (frame * 1000) / fps;
  const w = ib < 0 ? 0 : (images?.progress(mediaSeconds * 1000, timeOf(a), timeOf(a + 1)) ?? f - a);
  const box = (k: number) => (1 - w) * t.boxes[ia * 4 + k] + w * (ib >= 0 ? t.boxes[ib * 4 + k] : t.boxes[ia * 4 + k]);
  return {
    id: t.id,
    u1: box(0) / file.tracks.width,
    v1: box(1) / file.tracks.height,
    u2: box(2) / file.tracks.width,
    v2: box(3) / file.tracks.height,
    color: TrackRoleColors[t.role],
    interpolated: t.interpolated[ia] === 1,
    review: t.review.some((r) => Math.abs(r - f) <= fps * 0.5),
    label: t.name ? `${t.id} ${t.name}` : String(t.id),
  };
}

function loadedOf(file: PlayerTrackingFile): LoadedTracking {
  const tracks = indexTracks(file);
  return { file, tracks, byId: new Map(tracks.map((t) => [t.id, t])) };
}

/** Índices por cuadro para consultar en O(1) mientras se reproduce. */
export function indexTracks(file: PlayerTrackingFile): IndexedTrack[] {
  return file.tracks.tracks
    .filter((t) => t.frames.length)
    .map((t) => {
      const first = t.frames[0].frame;
      const last = t.frames[t.frames.length - 1].frame;
      const index = new Int32Array(last - first + 1).fill(-1);
      const boxes = new Float32Array(t.frames.length * 4);
      const interpolated = new Uint8Array(t.frames.length);
      t.frames.forEach((f, i) => {
        index[f.frame - first] = i;
        boxes.set([f.bbox.x1, f.bbox.y1, f.bbox.x2, f.bbox.y2], i * 4);
        interpolated[i] = f.interpolated ? 1 : 0;
      });
      return { id: t.id, role: t.role, name: t.name ?? '', first, last, index, boxes, interpolated, review: t.review };
    });
}

/** Cuenta jugadores por rol después de una corrección. */
function recomputeStats(file: PlayerTrackingFile): void {
  const stats = file.tracks.stats;
  const tracks = file.tracks.tracks;
  stats.tracks = tracks.length;
  stats.team0 = tracks.filter((t) => t.role === 'team0').length;
  stats.team1 = tracks.filter((t) => t.role === 'team1').length;
  stats.referees = tracks.filter((t) => t.role === 'referee').length;
  stats.others = tracks.filter((t) => t.role === 'other').length;
}
