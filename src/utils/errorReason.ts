const MAX_REASON_LENGTH = 200;

/**
 * Appends a short, user-facing reason to `message`: the first non-empty line of
 * the error's message (no stack), capped at 200 characters. Returns `message`
 * unchanged when the error has no message. The full error should still be
 * logged by the caller.
 */
export function withErrorReason(message: string, error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const reason = raw
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!reason) {
    return message;
  }
  const short =
    reason.length > MAX_REASON_LENGTH
      ? `${reason.slice(0, MAX_REASON_LENGTH - 3)}...`
      : reason;
  return `${message}: ${short}`;
}
