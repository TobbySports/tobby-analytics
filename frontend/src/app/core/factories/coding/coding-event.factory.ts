import { DatabaseType } from '../../models/database/database-type.model';
import { CodingCodeDocument, CodingEventDatabase, CodingEventDocument } from '../../services/database/coding-databases';
import { generateObjectId } from '../../utils/object-id.utils';

/**
 * Evento nuevo de un code en `time` (ms): empieza `preTime` antes y termina
 * `postTime` despues (segun el code). Si el payload trae inicio/fin
 * invertidos, se intercambian para no tener duraciones negativas.
 */
export function createCodingEvent(payload: Partial<CodingEventDocument> | null, timelineId: string, code: CodingCodeDocument, time: number | null = 0, baseId = generateObjectId()): CodingEventDocument {
  const eventId = `${DatabaseType.CodingEvent}|${baseId}`;
  const options = code.options ?? {};
  const currentTime = time || 0.0;
  const preTime = options['hasPreTime']?.checked ? (options['preTime']?.value ?? 0) : 0.0;
  const computedStartTime = Math.max(0.0, currentTime - preTime);
  const computedEndTime = options['hasPostTime']?.checked ? currentTime + (options['postTime']?.value ?? 0) : computedStartTime;
  const tempStartTime = payload?.startTime ?? computedStartTime;
  const tempEndTime = payload?.endTime ?? computedEndTime;
  const [startTime, endTime] = tempStartTime > tempEndTime ? [tempEndTime, tempStartTime] : [tempStartTime, tempEndTime];
  return {
    ...CodingEventDatabase.GetDefaultDocument(eventId, code.workspaceId),
    ...(payload ?? {}),
    startTime,
    eventTime: (endTime + startTime) * 0.5,
    endTime,
    _id: eventId,
    codeId: code._id,
    timelineId,
    options: {
      color: { color: options['eventColor']?.color ?? '#000000' },
      notes: { text: '' },
      ...(payload?.options ?? {}),
    },
  };
}
