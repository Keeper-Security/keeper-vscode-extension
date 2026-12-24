/**
 * Classifies errors thrown by the Keeper Secrets Manager SDK, so callers can
 * tell a request the server rejected (for example a `get_secret` above the
 * 30,000-record limit) from a transient, authentication or client error.
 *
 * The SDK throws `new Error(<raw JSON body>)` for an HTTP error reply, with the
 * cause in `result_code` (or the older `error` field). The record-limit code
 * is not documented by the SDK, so any server rejection that is not an
 * authentication error is treated as `server-rejected`. Once the code is
 * known, compare it here and treat other codes as `other`.
 */

export type KsmErrorKind = 'transient' | 'auth' | 'server-rejected' | 'other';

export interface KsmErrorClassification {
  kind: KsmErrorKind;
  /** The server's message (or code) for a `server-rejected` error, max 200 chars */
  serverMessage?: string;
}

/**
 * Substrings that mean the KSM configuration is not (or no longer) valid.
 * Also used by `KsmService` to detect an expired configuration.
 */
export const KSM_AUTH_ERROR_PATTERNS = [
  'access_denied',
  'signature is invalid',
  'authentication failed',
  'token expired',
  'Client Id is missing',
];

// Server result codes that are about the client or its credentials, not the request
const AUTH_RESULT_CODES = new Set(['access_denied', 'invalid_client_version', 'key']);

const NETWORK_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

const SDK_TIMEOUT_PATTERN = /timed out after \d+ms/i;
const SDK_SERVER_5XX_PATTERN = /unknown ksm error, code 5\d\d/i;
const MAX_SERVER_MESSAGE_LENGTH = 200;

function truncate(text: string): string {
  return text.length > MAX_SERVER_MESSAGE_LENGTH
    ? `${text.slice(0, MAX_SERVER_MESSAGE_LENGTH - 3)}...`
    : text;
}

function parseServerError(
  message: string
): { code?: string; message?: string } | null {
  const trimmed = message.trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }
  try {
    const body = JSON.parse(trimmed) as Record<string, unknown>;
    const code = body.result_code ?? body.error;
    return {
      code: typeof code === 'string' ? code : undefined,
      message: typeof body.message === 'string' ? body.message : undefined,
    };
  } catch {
    return null;
  }
}

export function classifyKsmError(error: unknown): KsmErrorClassification {
  if (!(error instanceof Error)) {
    return { kind: 'other' };
  }

  const nodeCode = (error as NodeJS.ErrnoException).code;
  if (
    error.name === 'KeeperThrottleError' ||
    (typeof nodeCode === 'string' && NETWORK_ERROR_CODES.has(nodeCode)) ||
    SDK_TIMEOUT_PATTERN.test(error.message) ||
    SDK_SERVER_5XX_PATTERN.test(error.message)
  ) {
    return { kind: 'transient' };
  }

  if (KSM_AUTH_ERROR_PATTERNS.some((p) => error.message.includes(p))) {
    return { kind: 'auth' };
  }

  const server = parseServerError(error.message);
  if (!server) {
    return { kind: 'other' };
  }
  if (server.code && AUTH_RESULT_CODES.has(server.code)) {
    return { kind: 'auth' };
  }
  if (server.code === 'throttled') {
    return { kind: 'transient' };
  }

  const serverMessage = server.message ?? server.code;
  return {
    kind: 'server-rejected',
    serverMessage: serverMessage ? truncate(serverMessage) : undefined,
  };
}
