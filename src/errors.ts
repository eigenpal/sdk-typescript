import type { ApiErrorEnvelope } from './generated/types.gen.js';

/**
 * Base class for every error the SDK throws.
 *
 * Sub-classes are dispatched on HTTP status: `EigenPalAuthError` for 401,
 * `EigenPalForbiddenError` for 403, `EigenPalNotFoundError` for 404,
 * `EigenPalConflictError` for 409, `EigenPalPayloadTooLargeError` for 413,
 * `EigenPalRateLimitError` for 429, `EigenPalServerError` for 5xx.
 * Validation failures (400) come back as `EigenPalValidationError` with
 * the parsed `issues[]` from the canonical `ApiErrorEnvelope`.
 */
export class EigenPalError extends Error {
  readonly status: number;
  /** The server's stable error word (`not_live`, `approval_required`, `not_found`, ...): branch on it. */
  readonly code?: string;
  /** What to do next, from the server. */
  readonly hint?: string;
  readonly requestId?: string;
  readonly envelope?: ApiErrorEnvelope;

  constructor(message: string, opts: { status: number; envelope?: ApiErrorEnvelope }) {
    super(message);
    this.name = 'EigenPalError';
    this.status = opts.status;
    this.code = opts.envelope?.code;
    this.hint = opts.envelope?.hint;
    this.requestId = opts.envelope?.requestId;
    this.envelope = opts.envelope;
  }
}

/** The server's sentence for an error envelope. */
const said = (envelope: ApiErrorEnvelope | undefined, fallback: string) =>
  envelope?.message ?? envelope?.issues?.[0]?.message ?? fallback;

export class EigenPalAuthError extends EigenPalError {
  constructor(envelope?: ApiErrorEnvelope) {
    super(
      said(
        envelope,
        'Invalid or missing API key. Generate one at studio.eigenpal.com → Developer → API Keys; ' +
          'pass it as `new EigenPalClient({ apiKey })` or set EIGENPAL_API_KEY.'
      ),
      { status: 401, envelope }
    );
    this.name = 'EigenPalAuthError';
  }
}

export class EigenPalForbiddenError extends EigenPalError {
  constructor(envelope?: ApiErrorEnvelope) {
    super(said(envelope, 'forbidden'), { status: 403, envelope });
    this.name = 'EigenPalForbiddenError';
  }
}

export class EigenPalNotFoundError extends EigenPalError {
  constructor(envelope?: ApiErrorEnvelope) {
    super(said(envelope, 'not found'), { status: 404, envelope });
    this.name = 'EigenPalNotFoundError';
  }
}

export class EigenPalValidationError extends EigenPalError {
  readonly issues: ApiErrorEnvelope['issues'];

  constructor(envelope: ApiErrorEnvelope) {
    const first = envelope.issues?.[0];
    super(envelope.message ?? (first ? `${first.field}: ${first.message}` : 'validation error'), {
      status: 400,
      envelope,
    });
    this.name = 'EigenPalValidationError';
    this.issues = envelope.issues;
  }
}

/** 409: the resource changed or already exists (e.g. a stale `expectedUpdatedAt`). */
export class EigenPalConflictError extends EigenPalError {
  constructor(envelope?: ApiErrorEnvelope) {
    super(said(envelope, 'conflict'), { status: 409, envelope });
    this.name = 'EigenPalConflictError';
  }
}

/** 413: the request body or uploaded file is larger than the server accepts. */
export class EigenPalPayloadTooLargeError extends EigenPalError {
  constructor(envelope?: ApiErrorEnvelope) {
    super(said(envelope, 'payload too large'), { status: 413, envelope });
    this.name = 'EigenPalPayloadTooLargeError';
  }
}

export class EigenPalRateLimitError extends EigenPalError {
  /** Seconds until the next request may succeed. From `Retry-After`. */
  readonly retryAfter?: number;

  constructor(envelope?: ApiErrorEnvelope, retryAfter?: number) {
    super(said(envelope, 'rate limit exceeded'), { status: 429, envelope });
    this.name = 'EigenPalRateLimitError';
    this.retryAfter = retryAfter;
  }
}

export class EigenPalServerError extends EigenPalError {
  constructor(status: number, envelope?: ApiErrorEnvelope) {
    // Without the API's own answer, a gateway in front of it spoke.
    const unsaid = [502, 503, 504].includes(status)
      ? `the server is not answering (HTTP ${status}): it is restarting or overloaded, or a proxy cannot reach it; try again shortly`
      : 'internal server error';
    super(said(envelope, unsaid), { status, envelope });
    this.name = 'EigenPalServerError';
  }
}

/** A request or a wait ran out. A wait carries the last record it saw in `record`. */
export class EigenPalTimeoutError extends EigenPalError {
  readonly record?: unknown;

  constructor(message = 'operation timed out', record?: unknown) {
    super(message, { status: 0 });
    this.name = 'EigenPalTimeoutError';
    this.record = record;
  }
}

/**
 * Map an HTTP response into the appropriate typed error. Used by the
 * `EigenPalClient` facade to wrap raw fetch errors before they bubble to user
 * code.
 */
export function errorFromResponse(
  status: number,
  envelope: ApiErrorEnvelope | undefined,
  retryAfter?: number
): EigenPalError {
  if (status === 400)
    return new EigenPalValidationError(
      envelope ?? {
        code: 'validation_failed',
        message: 'The request was refused.',
        hint: 'Check the request against the API reference.',
        issues: [],
        requestId: '',
      }
    );
  if (status === 401) return new EigenPalAuthError(envelope);
  if (status === 403) return new EigenPalForbiddenError(envelope);
  if (status === 404) return new EigenPalNotFoundError(envelope);
  if (status === 409) return new EigenPalConflictError(envelope);
  if (status === 413) return new EigenPalPayloadTooLargeError(envelope);
  if (status === 429) return new EigenPalRateLimitError(envelope, retryAfter);
  if (status >= 500) return new EigenPalServerError(status, envelope);
  return new EigenPalError(said(envelope, `unexpected status ${status}`), {
    status,
    envelope,
  });
}
