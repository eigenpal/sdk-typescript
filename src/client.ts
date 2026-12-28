/**
 * `EigenPalClient`: the generated surface (one method per CLI command, same
 * names) plus the hand-written project verbs `run`, `eval`, `release`,
 * `promote`, `rollback` and the `api` escape hatch.
 */
import { Core, readEnv, type CoreOptions } from './core.js';
import { EigenPalError } from './errors.js';
import { EigenPalClientBase } from './generated/resources.gen.js';
import type {
  AnonymizerBatch,
  AutomationDetail,
  CreatedProjectRelease,
  ExperimentDetail,
  ProjectPromotion,
  ProjectRollback,
  PromotionOperation,
  ReleaseOperation,
  Run,
  RunAccepted,
} from './generated/types.gen.js';
import {
  buildRunJsonBody,
  buildRunMultipart,
  hasFileInput,
  isFileInput,
  isPathFileInput,
  isReadStream,
  isUnnamedFile,
  resolveFileBlob,
  statUploadSize,
  unnamedFileError,
  type FileInput,
} from './lib/files.js';
import { DEFAULT_MULTIPART_MAX_BYTES, keysRequiringPreUpload } from './lib/upload-limits.js';
import {
  addAnonymizerFiles,
  batchSettled,
  checkAnonymizerFiles,
  RESOURCE_IMPLS,
  runSettled,
  waitUntil,
  type AnonymizeFile,
} from './resources.js';
import { uploadFile } from './upload-file.js';

export interface EigenPalOptions extends CoreOptions {
  /**
   * API key from Developer > API Keys. Defaults to `EIGENPAL_API_KEY`.
   */
  apiKey?: string;
  /** API base URL. Defaults to `EIGENPAL_BASE_URL`, then `https://api.eigenpal.com`. */
  baseUrl?: string;
  /** Project (slug or id) for project routes and name lookups. Defaults to `EIGENPAL_PROJECT`. */
  project?: string;
  /** Per-request timeout in milliseconds (default 60 000). */
  timeoutMs?: number;
  /** Retries on 429, 5xx and network errors (default 3). */
  maxRetries?: number;
  /**
   * Largest multipart run body before files are uploaded first (default
   * `EIGENPAL_MULTIPART_MAX_BYTES` or 4.5 MiB); `null` keeps every file in the
   * run request (self-hosted).
   */
  multipartMaxBytes?: number | null;
}

export type RunInput = Record<string, unknown>;

export interface RunOptions {
  /**
   * What to run: `live` (default), a release (`1.4.0`), a range of releases
   * (`^1.4`) or a 40-character commit sha. Also `name@version` in the first
   * argument.
   */
  version?: string;
  tags?: string[];
  /** Project slug. Also `project/name` in the first argument. */
  project?: string;
  overrides?: { steps?: Record<string, Record<string, unknown>> };
  metadata?: Record<string, unknown>;
  /** Wait for the outcome (default true, as `eigenpal run`). `false` answers as soon as it is queued. */
  wait?: boolean;
  /** How long to wait (default 30 minutes); then `EigenPalTimeoutError` with `.record`. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface EvalOptions {
  /** Example names; default every example of the dataset. */
  examples?: string[];
  /** A released version to evaluate; default what is live. */
  version?: string;
  /** Runs at the same time. */
  concurrency?: number;
  tags?: string[];
  project?: string;
  wait?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface LifecycleOptions {
  project?: string;
  /** Answer what would happen (`planned`) and change nothing. */
  dryRun?: boolean;
  wait?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * The EigenPal API client. Methods mirror the CLI: `eigenpal runs get <run>`
 * is `client.runs.get(run)`.
 *
 * ```ts
 * const client = new EigenPalClient({ project: 'finance-ops' }); // EIGENPAL_API_KEY from env
 * const run = await client.run('invoice-extract', { document: { path: './invoice.pdf' } });
 * for await (const r of client.runs.list({ state: 'failed' })) console.log(r.id);
 * ```
 */
export class EigenPalClient extends EigenPalClientBase {
  readonly #multipartMaxBytes: number | null;

  constructor(options: EigenPalOptions = {}) {
    const core = new Core(options);
    super(core, RESOURCE_IMPLS);
    this.#multipartMaxBytes = resolveMultipartMaxBytes(options.multipartMaxBytes);
  }

  /**
   * The live automation of a name in the project. The server answers 409
   * `ambiguous_project` when no project is given and several have the name.
   */
  async #automation(name: string, project?: string, signal?: AbortSignal) {
    const detail = await this.core.request<AutomationDetail>('automations.get', {
      path: { id: name },
      query: { project: project ?? this.core.project },
      signal,
    });
    return { detail };
  }

  /**
   * Run an automation (`[<project>/]<name>[@<version>]`) and wait for the
   * outcome: the answer is the `Run`. With `wait: false` the answer is
   * `RunAccepted`, as soon as it is queued. Inputs are values or files
   * (`{ path }`, Blob, `toFile(...)`); large files are uploaded first.
   * A failed run is data (`state: 'failed'`), not an exception.
   *
   * CLI: `eigenpal run [<project>/]<automation>[@<version>]` · Route: `POST /v1/runs`
   */
  run(
    automation: string,
    input: RunInput | undefined,
    options: RunOptions & { wait: false }
  ): Promise<RunAccepted>;
  run(automation: string, input?: RunInput, options?: RunOptions & { wait?: true }): Promise<Run>;
  run(automation: string, input?: RunInput, options?: RunOptions): Promise<Run | RunAccepted>;
  async run(
    automation: string,
    input: RunInput = {},
    options: RunOptions = {}
  ): Promise<Run | RunAccepted> {
    const address = parseAddress(automation);
    const prepared = await this.#prepareRunFileInputs(input, options.signal);
    const wait = options.wait ?? true;
    const start = {
      project: options.project ?? address.project ?? this.core.project,
      automation: address.automation,
      version: options.version ?? address.version,
      // The server holds a short run's answer, so it often returns in one call.
      wait: wait ? holdSeconds(this.core.timeoutMs, options.timeoutMs) : undefined,
    };
    const extra = {
      tags: options.tags,
      overrides: options.overrides,
      metadata: options.metadata,
    };
    const body = hasFileInput(prepared)
      ? (await buildRunMultipart({ ...start, ...extra, input: prepared })).formData
      : buildRunJsonBody(start, prepared, extra);
    const startedAt = this.core.now();
    const started = await this.core.request<Run | RunAccepted>('runs.start', {
      body,
      signal: options.signal,
    });
    if (!wait) return started as RunAccepted;
    if (runSettled(started)) return started as Run;
    return waitUntil(
      this.core,
      () =>
        this.core.request<Run>('runs.get', { path: { id: started.id }, signal: options.signal }),
      runSettled,
      {
        signal: options.signal,
        ...(options.timeoutMs !== undefined && {
          timeoutMs: options.timeoutMs - (this.core.now() - startedAt),
        }),
      }
    );
  }

  /**
   * Evaluate an automation on its dataset (what is live, or `version`) and
   * wait for the scores.
   *
   * CLI: `eigenpal eval <automation>[@<version>]` · Route: `POST /v1/automations/{id}/experiments`
   */
  async eval(automation: string, options: EvalOptions = {}): Promise<ExperimentDetail> {
    const address = parseAddress(automation);
    const { detail } = await this.#automation(
      address.automation,
      options.project ?? address.project,
      options.signal
    );
    const version = options.version ?? address.version;
    const created = await this.core.request<{ id: string }>('automations.experiments.create', {
      path: { id: detail.id },
      body: {
        ...(options.examples ? { examples: options.examples } : {}),
        ...(version ? { version } : {}),
        ...(options.concurrency ? { concurrency: options.concurrency } : {}),
        ...(options.tags ? { tags: options.tags } : {}),
      },
      signal: options.signal,
    });
    const read = () =>
      this.core.request<ExperimentDetail>('automations.experiments.get', {
        path: { id: detail.id, experimentId: created.id },
        signal: options.signal,
      });
    if (options.wait === false) return read();
    return waitUntil(
      this.core,
      read,
      (e) => ['succeeded', 'failed', 'cancelled'].includes(String(e.state)),
      options
    );
  }

  /**
   * Release the project: `patch`, `minor`, `major` or `X.Y.Z`. From a branch
   * (`branch`) it lands the branch first. The server works on it as an
   * operation; this polls it until it ends (`state`: succeeded with the
   * release in `result`, failed with `error`, or waiting for a person to
   * merge the request). `wait: false` answers the operation at once;
   * `dryRun` answers the plan.
   *
   * CLI: `eigenpal release <patch|minor|major|X.Y.Z>` · Route: `POST /v1/projects/{id}/releases`
   */
  release(
    size: string,
    options: LifecycleOptions & { notes?: string; ref?: string; branch?: string; dryRun: true }
  ): Promise<CreatedProjectRelease>;
  release(
    size: string,
    options?: LifecycleOptions & { notes?: string; ref?: string; branch?: string }
  ): Promise<ReleaseOperation>;
  release(
    size: string,
    options: LifecycleOptions & { notes?: string; ref?: string; branch?: string } = {}
  ): Promise<ReleaseOperation | CreatedProjectRelease> {
    return this.core.request<ReleaseOperation | CreatedProjectRelease>(
      'projects.releases.create',
      {
        body: {
          version: size,
          notes: options.notes,
          ref: options.ref,
          branch: options.branch,
          dryRun: options.dryRun,
        },
        project: options.project,
        signal: options.signal,
      },
      { project: 'path', wait: operationWait(options) }
    );
  }

  /**
   * Move a release or a checked commit to the next environment (`environment`).
   * The server works on it as an operation (it builds the source first when
   * needed); this polls it until the request is open (`result`) or it failed.
   * `wait: false` answers the operation at once; `dryRun` answers the plan.
   *
   * CLI: `eigenpal promote [version]` · Route: `POST /v1/projects/{id}/promote`
   */
  promote(
    version: string | undefined,
    options: LifecycleOptions & { environment?: string; ref?: string; dryRun: true }
  ): Promise<ProjectPromotion>;
  promote(
    version?: string,
    options?: LifecycleOptions & { environment?: string; ref?: string }
  ): Promise<PromotionOperation>;
  promote(
    version?: string,
    options: LifecycleOptions & { environment?: string; ref?: string } = {}
  ): Promise<PromotionOperation | ProjectPromotion> {
    return this.core.request<PromotionOperation | ProjectPromotion>(
      'projects.promote',
      {
        body: {
          environment: options.environment,
          ref: version ?? options.ref,
          dryRun: options.dryRun,
        },
        project: options.project,
        signal: options.signal,
      },
      { project: 'path', wait: operationWait(options) }
    );
  }

  /**
   * Make the build of an earlier release live again (default the one live
   * before). The release left is withdrawn unless `keepRelease`.
   *
   * CLI: `eigenpal rollback [version]` · Route: `POST /v1/projects/{id}/rollback`
   */
  rollback(
    version?: string,
    options: Omit<LifecycleOptions, 'wait' | 'timeoutMs'> & {
      keepRelease?: boolean;
      environment?: string;
    } = {}
  ): Promise<ProjectRollback> {
    return this.core.request<ProjectRollback>(
      'projects.rollback',
      {
        body: {
          to: version,
          keepRelease: options.keepRelease,
          environment: options.environment,
          dryRun: options.dryRun,
        },
        project: options.project,
        signal: options.signal,
      },
      { project: 'path' }
    );
  }

  /**
   * Any route of the API reference, by method and path (`/v1/...`): the
   * escape hatch, as `eigenpal api`. Answers the parsed JSON, or a `Blob` when
   * the route answers a file that is not JSON.
   */
  api(
    method: string,
    path: string,
    options: {
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
      signal?: AbortSignal;
    } = {}
  ): Promise<unknown> {
    return this.core.api(method, path, options);
  }

  /** Upload files that would push the multipart run body over the limit; keep the rest inline. */
  async #prepareRunFileInputs(input: RunInput, signal?: AbortSignal): Promise<RunInput> {
    for (const [key, value] of Object.entries(input ?? {})) {
      if (isUnnamedFile(value)) throw unnamedFileError(`The file for input "${key}"`);
    }
    if (!hasFileInput(input)) return input;
    const resolved: Array<{ key: string; file: FileInput; filename: string; size: number }> = [];
    for (const [key, value] of Object.entries(input)) {
      if (!isFileInput(value)) continue;
      if (isPathFileInput(value) || (isReadStream(value) && typeof value.path === 'string')) {
        try {
          const meta = await statUploadSize(value);
          const file: FileInput = isPathFileInput(value) ? value : { path: String(value.path) };
          resolved.push({ key, file, filename: meta.filename, size: meta.size });
          continue;
        } catch {
          // An unreadable path or a fake stream still goes inline.
        }
      }
      const { blob, filename } = await resolveFileBlob(value);
      resolved.push({ key, file: blob, filename, size: blob.size });
    }
    const upload = keysRequiringPreUpload(
      resolved.map(({ key, size }) => ({ key, size })),
      this.#multipartMaxBytes
    );
    const next: RunInput = { ...input };
    for (const { key, file, filename } of resolved) {
      if (upload.has(key)) {
        const uploaded = await uploadFile(this.core, file, {
          filename,
          signal,
          purpose: 'run_input',
        });
        next[key] = { $fileId: uploaded.id };
      } else if (typeof Blob !== 'undefined' && file instanceof Blob) {
        next[key] = new File([file], filename, { type: file.type || 'application/octet-stream' });
      } else {
        next[key] = file;
      }
    }
    return next;
  }

  /**
   * Replace personal data in documents with realistic fake values: a new
   * private batch with these files, for a person to review in Studio before
   * the copies are downloaded (`anonymizeBatches.download`). Answers the batch
   * with its documents; with `wait`, once nothing is queued or anonymizing.
   *
   * CLI: `eigenpal anonymize <path>...` · Route: `POST /v1/tools/anonymize/batches`
   */
  async anonymize(
    files: AnonymizeFile | AnonymizeFile[],
    options: AnonymizeOptions = {}
  ): Promise<AnonymizerBatch> {
    checkAnonymizerFiles(files);
    const created = await this.core.request<{ id: string }>('tools.anonymize.batches.create', {
      body: { name: options.name, keepOriginalNames: options.keepOriginalNames },
      signal: options.signal,
    });
    await addAnonymizerFiles(this.core, created.id, files, options.signal);
    const read = () =>
      this.core.request<AnonymizerBatch>('tools.anonymize.batches.get', {
        path: { batchId: created.id },
        signal: options.signal,
      });
    if (!options.wait) return read();
    return waitUntil(this.core, read, batchSettled, options);
  }
}

/** Most seconds the server is asked to hold a run start before it answers `202`. */
const SERVER_HOLD_SECONDS = 30;

/**
 * How long the server may hold a run start: well within the request's own timeout, or the answer
 * with the run's id is lost, and no longer than the caller waits. Undefined: not at all.
 */
function holdSeconds(requestTimeoutMs: number, waitTimeoutMs = Infinity): number | undefined {
  const seconds = Math.min(SERVER_HOLD_SECONDS, requestTimeoutMs / 2000, waitTimeoutMs / 1000);
  return Math.max(0, Math.floor(seconds)) || undefined;
}

/** `[<project>/]<automation>[@<version>]`, as the CLI writes it. The server checks the parts. */
function parseAddress(text: string): { project?: string; automation: string; version?: string } {
  const at = text.indexOf('@');
  const path = at < 0 ? text : text.slice(0, at);
  const slash = path.indexOf('/');
  return {
    ...(slash < 0 ? {} : { project: path.slice(0, slash) }),
    automation: path.slice(slash + 1),
    ...(at < 0 ? {} : { version: text.slice(at + 1) }),
  };
}

export interface AnonymizeOptions {
  /** Name of the batch; default a dated name. */
  name?: string;
  /** Name downloaded copies after the original files. */
  keepOriginalNames?: boolean;
  /** Wait until every document is anonymized (or failed). */
  wait?: boolean;
  /** How long to wait (default 30 minutes); then `EigenPalTimeoutError` with `.record`. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Poll a release or promotion operation until it ends (not for a dry run, which answers a plan). */
function operationWait(options: LifecycleOptions) {
  return {
    enabled: !options.dryRun && (options.wait ?? true),
    poll: 'projects.operations.get' as const,
    idParam: 'operationId',
    field: 'state',
    final: ['succeeded', 'failed', 'waiting'],
    timeoutMs: options.timeoutMs,
  };
}

function resolveMultipartMaxBytes(explicit: number | null | undefined): number | null {
  if (explicit !== undefined) {
    if (explicit === null) return null;
    if (Number.isSafeInteger(explicit) && explicit >= 0) return explicit;
    throw new EigenPalError('multipartMaxBytes must be a non-negative integer or null.', {
      status: 0,
    });
  }
  const raw = readEnv('EIGENPAL_MULTIPART_MAX_BYTES')?.trim().toLowerCase();
  if (!raw) return DEFAULT_MULTIPART_MAX_BYTES;
  if (raw === 'none' || raw === 'null' || raw === 'unlimited') return null;
  const parsed = Number(raw);
  if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  throw new EigenPalError(
    'EIGENPAL_MULTIPART_MAX_BYTES must be a non-negative integer or one of: none, null, unlimited.',
    { status: 0 }
  );
}
