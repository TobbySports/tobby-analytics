import { displaySize } from '../utils/video-rotation';
import { parsePath } from '../libs/path-parser';
import { DatabaseType } from '../models/database/database-type.model';
import { MediaType, TimelineMedia } from '../models/database/media.model';
import { TimelineType } from '../models/database/timeline.model';
import type { TimelineDocument } from '../services/database/timeline-database';
import { framesToMilliseconds } from '../utils/time.utils';
import type { WorkspaceInfo } from '../utils/workspace.utils';
import { createMediaFromImage, createMediaFromParams, createMediaFromVideo } from './media.factory';

const DefaultColor = '#ffffff';
const DefaultBackground = '#000000';
/** Slides y pizarras: 60 s de material, con 5 s visibles por defecto. */
const SlideLength = 60000;
const SlideVisibleLength = 5000;

/** Timeline con un media; la duracion, fps y tamano salen del media. */
export function createTimeline(name: string, type: TimelineType, timelineId: string, parentId: string | null, workspaceId: string, media: TimelineMedia, order = 0): TimelineDocument {
  const nowDate = Date.now();
  return {
    _id: timelineId,
    workspaceId,
    type: DatabaseType.Timeline,
    timelineType: type,
    parentId,
    sourceId: null,
    name,
    color: DefaultColor,
    notes: '',
    order,
    tags: [],
    dateCreation: nowDate,
    dateUpdate: nowDate,
    visible: true,
    lock: false,
    length: media.video.length,
    start: 0.0,
    end: framesToMilliseconds(media.video.frames - 1, media.video.fps),
    startOffset: 0.0,
    endOffset: 0.0,
    fps: media.video.fps,
    ...displaySize(media.video),
    game: null,
    medias: [media],
    backgroundColor: DefaultBackground,
    codingPadBackgroundColor: DefaultBackground,
    codingPadZoom: 1,
    cameraCenter: { x: (displaySize(media.video).width / displaySize(media.video).height) * 0.5, y: 0.5 },
    cameraZoom: 1.0,
    cameraLockScale: false,
    mute: false,
  };
}

export async function createTimelineForClip(timelineId: string, parentId: string | null, workspace: Pick<WorkspaceInfo, 'id' | 'folderPath'>, videoPath: string): Promise<TimelineDocument | null> {
  const media = await createMediaFromVideo(videoPath, timelineId, workspace);
  if (!media) {
    return null;
  }
  const timeline = createTimeline(parsePath(videoPath).name, TimelineType.Video, timelineId, parentId, workspace.id, media);
  timeline.color = '#FFFFFF';
  return timeline;
}

function slideLike(name: string, type: TimelineType, timelineId: string, parentId: string | null, workspaceId: string, media: TimelineMedia): TimelineDocument {
  const timeline = createTimeline(name, type, timelineId, parentId, workspaceId, media);
  timeline.color = '#898989';
  timeline.endOffset = SlideLength - SlideVisibleLength;
  return timeline;
}

export function createTimelineForSlide(name: string, timelineId: string, parentId: string | null, workspaceId: string): TimelineDocument {
  const media = createMediaFromParams('slide', SlideLength, 25.0, 1920, 1080, 0, MediaType.Slide, timelineId, workspaceId);
  return slideLike(name, TimelineType.Slide, timelineId, parentId, workspaceId, media);
}

export function createTimelineForTacticalBoard(name: string, timelineId: string, parentId: string | null, workspaceId: string): TimelineDocument {
  const media = createMediaFromParams('tactical-board', SlideLength, 25.0, 1920, 1080, 0, MediaType.TacticalBoard, timelineId, workspaceId);
  return slideLike(name, TimelineType.TacticalBoard, timelineId, parentId, workspaceId, media);
}

export async function createTimelineForImage(timelineId: string, parentId: string | null, workspace: Pick<WorkspaceInfo, 'id' | 'folderPath'>, imagePath: string): Promise<TimelineDocument | null> {
  const media = await createMediaFromImage(imagePath, SlideLength, 25.0, timelineId, workspace);
  if (!media) {
    return null;
  }
  return slideLike(parsePath(imagePath).name, TimelineType.Slide, timelineId, parentId, workspace.id, media);
}
