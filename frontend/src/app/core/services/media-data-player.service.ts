import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import type { TimelineMedia } from '../models/database/media.model';

/**
 * Que medias (videos/imagenes) muestra cada reproductor. Un media pertenece a
 * un solo reproductor a la vez; tambien hay un indice global por id.
 */
@Injectable({ providedIn: 'root' })
export class MediaDataPlayerService {
  private readonly _playbackByMediaId = new Map<string, string>();
  private readonly _mediasByPlaybackId = new Map<string, BehaviorSubject<ReadonlyMap<string, TimelineMedia>>>();
  private readonly _mediasById$ = new BehaviorSubject<ReadonlyMap<string, TimelineMedia>>(new Map());

  getMediasByPlaybackId$(playbackId: string): Observable<ReadonlyMap<string, TimelineMedia>> {
    return this._getOrCreate(playbackId).asObservable();
  }

  getMediasByPlaybackId(playbackId: string): ReadonlyMap<string, TimelineMedia> {
    return this._mediasByPlaybackId.get(playbackId)?.value ?? new Map();
  }

  getMediasById$(): Observable<ReadonlyMap<string, TimelineMedia>> {
    return this._mediasById$.asObservable();
  }

  getMedia(mediaId: string): TimelineMedia | null {
    const playbackId = this._playbackByMediaId.get(mediaId);
    return playbackId ? (this._mediasByPlaybackId.get(playbackId)?.value.get(mediaId) ?? null) : null;
  }

  getPlaybackIdByMediaId(mediaId: string): string | null {
    return this._playbackByMediaId.get(mediaId) ?? null;
  }

  /** Reemplaza los medias de un reproductor (los que ya no estan se liberan). */
  setMedias(playbackId: string, medias: ReadonlyMap<string, TimelineMedia>): void {
    const medias$ = this._getOrCreate(playbackId);
    for (const oldMediaId of medias$.value.keys()) {
      if (!medias.has(oldMediaId) && this._playbackByMediaId.get(oldMediaId) === playbackId) {
        this._playbackByMediaId.delete(oldMediaId);
      }
    }
    for (const mediaId of medias.keys()) {
      this._playbackByMediaId.set(mediaId, playbackId);
    }
    medias$.next(medias);
    this._emitMediasById();
  }

  /** El reproductor se cerro: suelta sus medias. */
  removePlayback(playbackId: string): void {
    const medias$ = this._mediasByPlaybackId.get(playbackId);
    if (!medias$) {
      return;
    }
    for (const mediaId of medias$.value.keys()) {
      if (this._playbackByMediaId.get(mediaId) === playbackId) {
        this._playbackByMediaId.delete(mediaId);
      }
    }
    medias$.complete();
    this._mediasByPlaybackId.delete(playbackId);
    this._emitMediasById();
  }

  private _getOrCreate(playbackId: string): BehaviorSubject<ReadonlyMap<string, TimelineMedia>> {
    let medias$ = this._mediasByPlaybackId.get(playbackId);
    if (!medias$) {
      medias$ = new BehaviorSubject<ReadonlyMap<string, TimelineMedia>>(new Map());
      this._mediasByPlaybackId.set(playbackId, medias$);
    }
    return medias$;
  }

  /** El indice global se arma desde cero: un media que se movio de reproductor no queda duplicado. */
  private _emitMediasById(): void {
    const mediasById = new Map<string, TimelineMedia>();
    for (const [mediaId, playbackId] of this._playbackByMediaId) {
      const media = this._mediasByPlaybackId.get(playbackId)?.value.get(mediaId);
      if (media) {
        mediasById.set(mediaId, media);
      }
    }
    this._mediasById$.next(mediasById);
  }
}
