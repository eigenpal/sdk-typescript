/**
 * The transport: API key and base URL, telemetry headers, timeouts, retries
 * (429 and 5xx; a non-idempotent call only when the server refused it), error
 * mapping, JSON and binary bodies, waiting, and `call(opId, ...)`.
 *
 * Hand-written. Every request goes through an operation id of
 * `generated/operations.gen.ts`; `api()` is the one escape hatch.
 */
import { EigenPalError, EigenPalTimeoutError, errorFromResponse } from './errors.js';
import { OPERATIONS, type OperationId } from './generated/operations.gen.js';
import type { ApiErrorEnvelope } from './generated/types.gen.js';
import { PagePromise, type PageShape } from './page.js';
import { buildTelemetryHeaders } from './telemetry.js';

export interface CoreOptions {
  apiKey?: string;
  baseUrl?: string;
  project?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof globalThis.fetch;
  defaultHeaders?: Record<string, string>;
}

export interface CallRequest {
  path?: Record<string, string | undefined>;
  query?: Record<string, unknown>;
  body?: unknown;
  project?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export interface WaitSpec {
  enabled: boolean;
  /** Operation to poll with the answer's `id`. */
  poll: OperationId;
  /** The path parameter that takes the answer's `id` (default `id`). */
  idParam?: string;
  field: string;
  final: readonly string[];
  timeoutMs?: number;
}

export interface CallMeta {
  project?: 'path' | 'query' | 'body';
  binary?: boolean;
  wait?: WaitSpec;
}

export const DEFAULT_BASE_URL = 'https://api.eigenpal.com';
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;
export const DEFAULT_WAIT_TIMEOUT_MS = 30 * 60_000;
const POLL_START_MS = 2_000;
const POLL_MAX_MS = 5_000;

/** Read one env var as a fallback (a published SDK cannot use `@eigenpal/env`). */
export function readEnv(name: string): string | undefined {
  // eslint-disable-next-line no-process-env
  if (typeof process === 'undefined' || !process.env) return undefined;
  // eslint-disable-next-line no-process-env
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

/** A signal that aborts when any of `signals` does (AbortSignal.any where the runtime has it). */
function anySignal(signals: AbortSignal[]): AbortSignal {
  const any = (AbortSignal as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (any) return any(signals);
  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) {
      controller.abort(s.reason);
      break;
    }
    s.addEventListener('abort', () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const abort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });

export class Core {
  readonly baseUrl: string;
  readonly project: string | undefined;
  private readonly apiKey: string;
  /** Limit of one request. */
  readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly headers: Record<string, string>;
  private readonly hasCallerHeaders: boolean;
  /** Clock and sleep, replaceable in tests. */
  sleep = sleep;
  now = () => Date.now();

  constructor(options: CoreOptions = {}) {
    const apiKey = options.apiKey ?? readEnv('EIGENPAL_API_KEY');
    if (!apiKey) {
      throw new EigenPalError(
        'Missing API key. Pass `new EigenPalClient({ apiKey })` or set the EIGENPAL_API_KEY environment variable.',
        { status: 0 }
      );
    }
    this.apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? readEnv('EIGENPAL_BASE_URL') ?? DEFAULT_BASE_URL).replace(
      /\/+$/,
      ''
    );
    this.project = options.project ?? readEnv('EIGENPAL_PROJECT');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.hasCallerHeaders = Object.keys(options.defaultHeaders ?? {}).length > 0;
    this.headers = {
      Authorization: `Bearer ${apiKey}`,
      ...buildTelemetryHeaders(),
      ...(options.defaultHeaders ?? {}),
    };
  }

  /** Call one operation of the table. */
  async request<T>(op: OperationId, req: CallRequest, meta: CallMeta = {}): Promise<T> {
    const prepared = this.withProject(op, req, meta);
    const first = await this.send(op, prepared, meta);
    const wait = meta.wait;
    if (!wait?.enabled) return first.body as T;
    return (await this.waitFor(op, prepared, meta, first)) as T;
  }

  /** Call a list operation and answer its page, iterable over every item. */
  page<T, R>(
    op: OperationId,
    req: CallRequest,
    meta: CallMeta & { list: PageShape }
  ): PagePromise<T, R> {
    return new PagePromise<T, R>(meta.list, req.query?.cursor as string | undefined, (cursor) =>
      this.request<R>(op, { ...req, query: { ...req.query, cursor } }, meta)
    );
  }

  /** The escape hatch: any route, by method and path (`/v1/...`). A file is answered as a `Blob`. */
  async api(
    method: string,
    path: string,
    options: { query?: Record<string, unknown>; body?: unknown; signal?: AbortSignal } = {}
  ): Promise<unknown> {
    const verb = method.toUpperCase();
    const { response, body } = await this.fetchWithRetries<Blob>(
      verb,
      this.url(path, options.query),
      options.body,
      // A GET may be answered with a file, also from signed storage.
      { signal: options.signal, idempotent: verb !== 'POST', binary: verb === 'GET' },
      (answer) => answer.blob()
    );
    if (verb === 'HEAD') return null;
    if (isFileAnswer(response)) return body;
    try {
      return parseJson(await body.text());
    } catch (err) {
      // Text that no header marks as a file.
      if (/json/i.test(response.headers.get('content-type') ?? '')) throw err;
      return body;
    }
  }

  /** Raw response of an operation (streams, files); the status is checked. */
  async raw(op: OperationId, req: CallRequest, meta: CallMeta = {}): Promise<Response> {
    const prepared = this.withProject(op, req, meta);
    const spec = OPERATIONS[op] as { method: string; path: string; idempotent?: false };
    const { response } = await this.fetchWithRetries(
      spec.method,
      this.url(fillPath(spec.path, prepared.path), prepared.query),
      prepared.body,
      {
        signal: prepared.signal,
        idempotent: spec.idempotent !== false,
        headers: prepared.headers,
        binary: true,
      },
      async () => undefined
    );
    return response;
  }

  private withProject(op: OperationId, req: CallRequest, meta: CallMeta): CallRequest {
    if (!meta.project) return req;
    const project = req.project ?? this.project;
    if (meta.project === 'path') {
      if (!project) {
        throw new EigenPalError(
          `${op} needs a project: pass \`project\`, \`new EigenPalClient({ project })\` or set EIGENPAL_PROJECT.`,
          { status: 0 }
        );
      }
      return { ...req, path: { ...req.path, id: project } };
    }
    if (!project) return req;
    if (meta.project === 'query') return { ...req, query: { project, ...req.query } };
    return { ...req, body: { project, ...(req.body as object) } };
  }

  private async send(
    op: OperationId,
    req: CallRequest,
    meta: CallMeta
  ): Promise<{ status: number; body: unknown; retryAfter?: number }> {
    const spec = OPERATIONS[op] as { method: string; path: string; idempotent?: false };
    const { response, body } = await this.fetchWithRetries<string | Blob>(
      spec.method,
      this.url(fillPath(spec.path, req.path), req.query),
      req.body,
      {
        signal: req.signal,
        idempotent: spec.idempotent !== false,
        headers: req.headers,
        binary: meta.binary,
      },
      meta.binary ? (r) => r.blob() : readText
    );
    const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
    return {
      status: response.status,
      body: typeof body === 'string' ? parseJson(body) : body,
      retryAfter,
    };
  }

  private async waitFor(
    op: OperationId,
    req: CallRequest,
    meta: CallMeta,
    first: { status: number; body: unknown; retryAfter?: number }
  ) {
    const wait = meta.wait!;
    const deadline = this.now() + (wait.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS);
    let current = first;
    let delay = POLL_START_MS;
    for (;;) {
      if (isFinal(current.body, wait)) return current.body;
      const left = deadline - this.now();
      if (left <= 0) {
        throw new EigenPalTimeoutError(
          'The wait ran out; the record is in `.record`.',
          current.body
        );
      }
      await this.sleep(Math.min(delay, left), req.signal);
      delay = Math.min(POLL_MAX_MS, Math.round(delay * 1.5));
      const key = wait.idParam ?? 'id';
      const id = (current.body as { id?: string }).id ?? req.path?.[key];
      const path = { ...req.path, [key]: id! };
      // Reading a record again asks for the same parts of it (`expand`).
      const query = wait.poll === op ? req.query : undefined;
      current = await this.send(wait.poll, { path, query, signal: req.signal }, {});
    }
  }

  /**
   * A download may be answered with a redirect to signed storage. `fetch` takes the API key off a
   * request to another origin, but not the caller's `defaultHeaders`, which may hold a token too:
   * that request is made here, without any of them.
   */
  private async fetchAnswer(url: string, init: RequestInit, binary = false): Promise<Response> {
    if (!binary || !this.hasCallerHeaders) return this.fetchImpl(new Request(url, init));
    let from = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await this.fetchImpl(new Request(from, { ...init, redirect: 'manual' }));
      // Browsers do not say where a redirect leads, so there `fetch` follows it.
      if (response.type === 'opaqueredirect') return this.fetchImpl(new Request(from, init));
      const location = REDIRECTS.has(response.status) && response.headers.get('location');
      if (!location) return response;
      await response.body?.cancel();
      const next = new URL(location, from);
      if (next.origin !== new URL(from).origin)
        return this.fetchImpl(new Request(next, { signal: init.signal }));
      from = next.href;
    }
    throw new TypeError('Too many redirects.');
  }

  /** `baseUrl` + `/v1/...`, without a doubled `/api/v1` or `/v1`. */
  url(path: string, query?: Record<string, unknown>): string {
    if (/^https?:\/\//i.test(path)) return withQuery(path, query);
    const base = this.baseUrl;
    let joined: string;
    if (/\/api\/v1$/.test(base) && path.startsWith('/v1/')) joined = base + path.slice(3);
    else if (/\/v1$/.test(base) && path.startsWith('/v1/')) joined = base + path.slice(3);
    else if (path.startsWith('/api/v1/') && /\/v1$/.test(base)) joined = base + path.slice(7);
    else if (path.startsWith('/api/v1/') && /\/api$/.test(base)) joined = base + path.slice(4);
    else if (path.startsWith('/api/v1/')) joined = base + path.slice(4);
    else joined = base + path;
    return withQuery(joined, query);
  }

  /**
   * Send with retries and take the answer with `read`: an answer that breaks off or stalls while
   * it is read counts as a lost one.
   */
  async fetchWithRetries<T>(
    method: string,
    url: string,
    body: unknown,
    options: {
      signal?: AbortSignal;
      idempotent: boolean;
      headers?: Record<string, string>;
      binary?: boolean;
    },
    read: (response: Response) => Promise<T>
  ): Promise<{ response: Response; body: T }> {
    for (let attempt = 0; ; attempt++) {
      const canRetry = attempt < this.maxRetries;
      let response: Response;
      // The request timeout holds also when the caller passes a signal: either one ends the request.
      const timeout = AbortSignal.timeout(this.timeoutMs);
      const signal = options.signal ? anySignal([options.signal, timeout]) : timeout;
      const retryOrThrow = async (err: unknown) => {
        const timedOut = isAbort(err) && timeout.aborted;
        if (options.signal?.aborted || (isAbort(err) && !timedOut)) throw err;
        if (!options.idempotent || !canRetry) throw timedOut ? new EigenPalTimeoutError() : err;
        await this.sleep(backoff(attempt), options.signal);
      };
      try {
        response = await this.fetchAnswer(
          url,
          {
            method,
            headers: { ...this.headers, ...contentType(body), ...options.headers },
            body: encodeBody(body),
            signal,
            ...(isStream(body) ? { duplex: 'half' } : {}),
          } as RequestInit,
          options.binary
        );
      } catch (err) {
        await retryOrThrow(err);
        continue;
      }
      const retriable = options.idempotent
        ? response.status >= 500 || response.status === 429
        : response.status === 429 ||
          (response.status === 503 && response.headers.has('retry-after'));
      if (retriable && canRetry) {
        await this.sleep(retryDelay(response, attempt), options.signal);
        continue;
      }
      if (!response.ok) {
        // A gateway answers 413, 429 and 5xx with a page of its own; those keep their error class.
        if (response.status !== 413 && response.status !== 429 && response.status < 500)
          assertApiHost(response);
        const envelope = (await response.json().catch(() => undefined)) as
          ApiErrorEnvelope | undefined;
        throw errorFromResponse(
          response.status,
          envelope,
          parseRetryAfter(response.headers.get('retry-after'))
        );
      }
      assertApiHost(response, options.binary);
      try {
        return { response, body: await read(response) };
      } catch (err) {
        await retryOrThrow(err);
      }
    }
  }

  /** The API key (for upload helpers that talk to the same host). */
  get authorization(): string {
    return `Bearer ${this.apiKey}`;
  }
}

/** Whether an answer is a file and not the JSON of a route. A file that is itself JSON is parsed. */
function isFileAnswer(response: Response): boolean {
  const type = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (/[/+]json\b/.test(type)) return false;
  return (
    response.headers.has('content-disposition') || !(type === '' || type.startsWith('text/plain'))
  );
}

const readText = (response: Response) => response.text();
const parseJson = (text: string): unknown => (text ? JSON.parse(text) : null);

function isFinal(record: unknown, wait: WaitSpec): boolean {
  const r = record as Record<string, unknown> | null;
  if (!r) return false;
  return wait.final.includes(String(r[wait.field]));
}

export function fillPath(
  template: string,
  params: Record<string, string | undefined> = {}
): string {
  return template.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined)
      throw new EigenPalError(`Missing path parameter ${name} for ${template}.`, { status: 0 });
    // Catch-all params (`{path}`, `{filename}`) keep their slashes.
    return name === 'path' || name === 'filename'
      ? value.split('/').map(encodeURIComponent).join('/')
      : encodeURIComponent(value);
  });
}

function withQuery(url: string, query?: Record<string, unknown>): string {
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    // A list filter repeats its key (`?state=failed&state=cancelled`).
    if (Array.isArray(value)) for (const item of value) params.append(key, String(item));
    else params.append(key, String(value));
  }
  const s = params.toString();
  return s ? `${url}${url.includes('?') ? '&' : '?'}${s}` : url;
}

const isStream = (body: unknown) =>
  !!body && typeof body === 'object' && typeof (body as { pipe?: unknown }).pipe === 'function';

function isRawBody(body: unknown): boolean {
  return (
    body instanceof FormData ||
    body instanceof Blob ||
    body instanceof ArrayBuffer ||
    body instanceof Uint8Array ||
    body instanceof URLSearchParams ||
    typeof body === 'string' ||
    isStream(body) ||
    (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream)
  );
}

function contentType(body: unknown): Record<string, string> {
  if (body === undefined || isRawBody(body)) return {};
  return { 'Content-Type': 'application/json' };
}

function encodeBody(body: unknown): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (isRawBody(body)) return body as BodyInit;
  return JSON.stringify(body);
}

function assertApiHost(response: Response, binary = false): void {
  const type = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (!type.includes('html')) return;
  // A file of the API that is itself HTML: only the API names the file it sends.
  if (binary && response.ok && response.headers.has('content-disposition')) return;
  throw new EigenPalError(
    `Expected a ${binary ? 'binary' : 'JSON'} response from the API but got Content-Type "${type}". ` +
      'This usually means `baseUrl` points at a non-API host (the marketing site or a proxy). ' +
      'Set `baseUrl` to your EigenPal instance, e.g. "https://api.eigenpal.com".',
    { status: response.status }
  );
}

const backoff = (attempt: number) => 250 * 2 ** attempt;

function retryDelay(response: Response, attempt: number): number {
  const seconds = parseRetryAfter(response.headers.get('retry-after'));
  return seconds !== undefined ? seconds * 1000 : backoff(attempt);
}

export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

const isAbort = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ['AbortError', 'TimeoutError'].includes((err as { name?: string }).name ?? '');
