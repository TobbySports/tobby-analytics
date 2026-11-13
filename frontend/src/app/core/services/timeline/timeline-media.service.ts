import { Injectable, signal } from '@angular/core';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { mediaTimeAt, type SequencePause } from '../playback/pauses';

export interface TimelineFrame { time: number; url: string }
export interface TimelineMediaSource {
  path: string;
  revision: number;
  fromTime: number;
  duration: number;
  hasAudio: boolean;
  hasVideo: boolean;
  /** Pausas de la secuencia: ahí la miniatura es el cuadro congelado y después todo se corre. */
  pauses?: readonly SequencePause[];
}

/** Miniaturas visibles y forma de onda compacta de una fuente local. */
@Injectable({ providedIn: 'root' })
export class TimelineMediaService {
  readonly frames = signal<readonly TimelineFrame[]>([]);
  readonly waveform = signal<readonly number[]>([]);
  readonly error = signal('');
  private source: TimelineMediaSource | null = null;
  private key = '';
  private pausesKey = '[]';
  private readonly cache = new Map<string, string>();
  private readonly pending = new Set<string>();
  /** Momentos de la secuencia que esperan la misma miniatura (con pausas, varios ven el mismo cuadro). */
  private readonly waiting = new Map<string, number[]>();
  private readonly queue: { key: string; time: number; mediaMs: number; sourceKey: string; source: TimelineMediaSource }[] = [];
  private running = 0;
  private readonly waveCache = new Map<string, readonly number[]>();

  setSource(source: TimelineMediaSource | null): void {
    const key = source ? `${source.path}|${source.revision}|${source.fromTime}` : '';
    const pausesKey = JSON.stringify(source?.pauses ?? []);
    if (key === this.key) {
      // Cambiaron sólo las pausas: las miniaturas se reubican (las ya leídas se reusan), la onda no se vuelve a leer.
      if (pausesKey !== this.pausesKey) {
        this.pausesKey = pausesKey;
        this.source = source;
        this.frames.set([]);
        for (const job of this.queue) this.pending.delete(job.key);
        this.queue.length = 0;
        this.waiting.clear();
      }
      return;
    }
    this.pausesKey = pausesKey;
    this.key = key;
    this.source = source;
    this.frames.set([]);
    this.waveform.set([]);
    this.error.set('');
    for (const job of this.queue) this.pending.delete(job.key);
    this.queue.length = 0;
    this.waiting.clear();
    if (source?.hasAudio) void this.loadWaveform(source, key);
  }

  requestVisible(start: number, end: number, zoom: number): void {
    const source = this.source;
    if (!source?.hasVideo) return;
    for (const job of this.queue) this.pending.delete(job.key);
    this.queue.length = 0;
    this.waiting.clear();
    const step = Math.max(1000, Math.ceil(96 / Math.max(1, zoom)) * 1000);
    const first = Math.max(0, Math.floor(start / step) * step);
    const last = Math.min(end, first + step * 16);
    const wanted: TimelineFrame[] = [];
    for (let time = first; time <= last; time += step) {
      // El cuadro del archivo que se ve en ese momento de la secuencia.
      const mediaMs = Math.round(mediaTimeAt(time, source.pauses ?? []) + source.fromTime);
      const key = `${this.key}|${mediaMs}|96`;
      const url = this.cache.get(key);
      if (url) wanted.push({ time, url });
      else {
        this.waiting.set(key, [...(this.waiting.get(key) ?? []), time]);
        if (this.pending.has(key)) continue;
        this.pending.add(key);
        this.queue.push({ key, time, mediaMs, sourceKey: this.key, source });
      }
    }
    this.frames.set(wanted);
    this.pump();
  }

  private pump(): void {
    while (this.running < 2 && this.queue.length) {
      const job = this.queue.shift()!;
      if (job.sourceKey !== this.key) { this.pending.delete(job.key); continue; }
      this.running++;
      invoke<string>('media_thumbnail', { path: job.source.path, timeMs: job.mediaMs, width: 96 })
        .then((path) => {
          const url = convertFileSrc(path);
          this.cache.set(job.key, url);
          if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
          const times = new Set(this.waiting.get(job.key) ?? [job.time]);
          this.waiting.delete(job.key);
          if (job.sourceKey === this.key) this.frames.update((frames) => [...frames.filter((frame) => !times.has(frame.time)), ...[...times].map((time) => ({ time, url }))]);
        })
        .catch((error) => { if (job.sourceKey === this.key) this.error.set(`No se pudieron cargar miniaturas: ${String(error)}`); })
        .finally(() => { this.pending.delete(job.key); this.running--; this.pump(); });
    }
  }

  private async loadWaveform(source: TimelineMediaSource, key: string): Promise<void> {
    const cached = this.waveCache.get(key);
    if (cached) { this.waveform.set(cached); return; }
    try {
      const peaks = await invoke<number[]>('media_waveform', { path: source.path, maxPoints: 4096 });
      this.waveCache.set(key, peaks);
      if (this.waveCache.size > 8) this.waveCache.delete(this.waveCache.keys().next().value!);
      if (key === this.key) this.waveform.set(peaks);
    } catch (error) {
      if (key === this.key) this.error.set(`No se pudo generar la forma de onda: ${String(error)}`);
    }
  }
}
