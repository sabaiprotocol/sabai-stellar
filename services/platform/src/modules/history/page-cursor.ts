import { ApiError } from '../../common/api-error.ts';

/**
 * The cursor of a page: the generation of the deployment and the last event.
 * After a new deployment an old cursor is an error. Without the generation, it
 * would point into the events of other contracts.
 */
export function encodeCursor(generation: number, eventId: string): string {
  return Buffer.from(`${generation}:${eventId}`).toString('base64url');
}

/** @returns the id of the last event of the page before */
export function decodeCursor(generation: number, cursor: string): string {
  const match = /^(\d{1,9}):(\d{19}-\d{10})$/.exec(Buffer.from(cursor, 'base64url').toString());
  if (!match?.[1] || !match[2]) throw new ApiError('invalid_request', 'cursor: is not valid');
  if (Number(match[1]) !== generation) {
    throw new ApiError('invalid_request', 'cursor: is from an earlier deployment. Start again');
  }
  return match[2];
}
