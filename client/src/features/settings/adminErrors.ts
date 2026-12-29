import { isApiError } from '../../api/errors';
import { table } from '../../lib/cn';

/** Safe text for the user-administration refusals (issue codes from `details.issues`, P6-07). */
const ISSUE_TEXT = table<string, string>({
  SELF_ROLE_CHANGE: 'You cannot change your own role.',
  SELF_DEACTIVATION: 'You cannot deactivate your own account.',
  LAST_ACTIVE_ADMIN:
    'This is the last active administrator. Make another user an administrator first.',
});

/** Message for a failed admin mutation: the issue code first, then the error code; never server text. */
export function adminErrorMessage(error: unknown): string {
  if (!isApiError(error)) return 'The change could not be made. Try again.';
  for (const issue of error.issues) {
    const text = ISSUE_TEXT.get(issue.code);
    if (text) return text;
  }
  if (error.code === 'RESOURCE_ALREADY_EXISTS') return 'A user with this email already exists.';
  if (error.code === 'RESOURCE_NOT_FOUND') return 'This user no longer exists. Reload the list.';
  if (error.code === 'SYNTACTIC_VALIDATION_FAILED') {
    return 'Check the email and use a password of 8 to 128 characters.';
  }
  return error.userMessage;
}
