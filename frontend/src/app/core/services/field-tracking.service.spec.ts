import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FieldTrackingService, fieldCalibrationTimestamp, nearestEditableFieldFrame } from './field-tracking.service';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import type { FieldCalibrationFrame, LocalFieldCalibration } from './rendering/binary-data/local-field-calibration.model';

function frame(timestamp: number, source: FieldCalibrationFrame['source'], observations: FieldCalibrationFrame['observations'] = []): FieldCalibrationFrame {
  return {
    frame_index: Math.round((timestamp - 1_000) / 40), timestamp_ms: timestamp, scene_id: 0,
    source, state: source === 'propagated' ? 'propagated' : 'confirmed',
    observations, field_to_video_homography: [1, 0, 0, 0, 1, 0, 0, 0, 1], camera: null, quality: null,
  };
}

function calibration(frames: FieldCalibrationFrame[]): LocalFieldCalibration {
  return {
    version: 1, videoPath: 'video.mp4', videoWidth: 1280, videoHeight: 720, fps: 25,
    startMs: 1_000, endMs: 21_000, fieldLengthM: 105, fieldWidthM: 68,
    proposalModel: 'small', refinementModel: 'w18', seconds: 20,
    confirmedAnchors: 1, candidateFrames: 0, propagatedFrames: 1, gaps: 0, frames,
  };
}

describe('field calibration editing time', () => {
  it('does not add fromTime twice to an absolute timeline cursor', () => {
    expect(fieldCalibrationTimestamp({ startMs: 1_000, endMs: 21_000 }, 11_000, 1_000)).toBe(11_000);
  });

  it('adds fromTime to a cursor relative to the clip', () => {
    expect(fieldCalibrationTimestamp({ startMs: 1_000, endMs: 21_000 }, 500, 1_000)).toBe(1_500);
  });

  it('loads the nearest observed anchor instead of an empty propagated frame at the clip end', () => {
    const observation = [{ landmark: 'center-circle-left' as const, position_px: [640, 360] as [number, number], confidence: 0.9, source: 'automatic' as const }];
    const file = calibration([
      frame(19_000, 'automatic', observation),
      frame(21_000, 'propagated'),
    ]);
    expect(nearestEditableFieldFrame(file, 21_000)?.timestamp_ms).toBe(19_000);
    expect(nearestEditableFieldFrame(file, 21_000)?.observations).toHaveLength(1);
  });
});

describe('Líneas de calibración en el reproductor', () => {
  const editor = { editingPlayer: true, presenting: false };
  beforeEach(() => {
    localStorage.removeItem('tobby.fieldCalibration.linesVisible');
    TestBed.resetTestingModule();
  });

  it('están ocultas por defecto y el interruptor las muestra y se recuerda', () => {
    const service = TestBed.inject(FieldTrackingService);
    expect(service.linesVisible()).toBe(false);
    expect(service.shouldDrawLines(editor)).toBe(false);
    service.setLinesVisible(true);
    expect(service.shouldDrawLines(editor)).toBe(true);
    expect(localStorage.getItem('tobby.fieldCalibration.linesVisible')).toBe('1');
    TestBed.resetTestingModule();
    expect(TestBed.inject(FieldTrackingService).linesVisible()).toBe(true);
  });

  it('se ven al corregir un cuadro a mano aunque estén ocultas', () => {
    const service = TestBed.inject(FieldTrackingService);
    service.requestManual({} as WorkspaceTimeline, 1_000);
    expect(service.shouldDrawLines(editor)).toBe(true);
    service.closeManual();
    expect(service.shouldDrawLines(editor)).toBe(false);
  });

  it('nunca aparecen en presentación, segunda pantalla, Showcase ni vista previa', () => {
    const service = TestBed.inject(FieldTrackingService);
    service.setLinesVisible(true);
    service.requestManual({} as WorkspaceTimeline, 1_000);
    expect(service.shouldDrawLines({ editingPlayer: true, presenting: true })).toBe(false);
    expect(service.shouldDrawLines({ editingPlayer: false, presenting: false })).toBe(false);
  });
});
