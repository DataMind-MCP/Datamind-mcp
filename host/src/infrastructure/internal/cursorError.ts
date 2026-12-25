import { SyntacticValidationError } from '../../domain/errors/AppError.js';

/** Same 400 in live and demo mode for an activity cursor that was not issued by the server. */
export const invalidCursorError = (): SyntacticValidationError =>
  new SyntacticValidationError([{ path: 'query.cursor', code: 'invalid_cursor', message: 'Invalid cursor' }]);
