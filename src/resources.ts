/**
 * The custom methods (SDK_GEN_DECISION section 5): the generated classes
 * declare them, these subclasses fill them. Every request is an operation of
 * the table (`core.request(opId, ...)`), never a path string.
 */
import { DEFAULT_WAIT_TIMEOUT_MS, type Core } from './core.js';
import {
  EigenPalConflictError,
  EigenPalError,
  EigenPalNotFoundError,
  EigenPalTimeoutError,
} from './errors.js';
import {
  AnonymizeBatchesResource as AnonymizeBatchesBase,
  DatasetsReviewsResource as DatasetsReviewsBase,
  EmailServersResource as EmailServersBase,
  ExperimentsResource as ExperimentsBase,
  FilesResource as FilesBase,
  RunsResource as RunsBase,
  type ResourceImpls,
} from './generated/resources.gen.js';
import type {
  AnonymizerBatch,
  AnonymizerDocument,
  DatasetReviewDetail,
  DatasetReviewInboxList,
  EmailServer,
  EmailServerCreateBody,
  EmailServerList,
  ExperimentDetail,
  ExperimentRef,
  Run,
  RunArtifactsResponse,
  RunEvent,
  RunEventsResponse,
  File as UploadedFile,
} from './generated/types.gen.js';
import {
  isFileInput,
  isUnnamedFile,
  resolveFileBlob,
  unnamedFileError,
  type FileInput,
} from './lib/files.js';
import { runEventReader } from './shared/run-events.js';
import { keptSmtpConnection } from './shared/smtp.js';
import { sendFormWithFile, uploadFile, type UploadOptions } from './upload-file.js';

type Signal = { signal?: AbortSignal };
type Wait = { wait?: boolean; timeoutMs?: number };

/** Poll `read` until `done`, backing off from 2 s to 5 s; out of time raises with the last record. */
export async function waitUntil<T>(
  core: Core,
  read: () => Promise<T>,
  done: (record: T) => boolean,
  options: { timeoutMs?: number; signal?: AbortSignal; first?: T } = {}
): Promise<T> {
  const deadline = core.now() + (options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS);
  let record = options.first ?? (await read());
  let delay = 2_000;
  while (!done(record)) {
    const left = deadline - core.now();
    if (left <= 0) {
      throw new EigenPalTimeoutError('The wait ran out; the record is in `.record`.', record);
    }
    await core.sleep(Math.min(delay, left), options.signal);
    delay = Math.min(5_000, Math.round(delay * 1.5));
    record = await read();
  }
  return record;
}

const RUN_FINAL = new Set(['succeeded', 'failed', 'cancelled', 'waiting']);
const EXPERIMENT_FINAL = new Set(['succeeded', 'failed', 'cancelled']);
const REVIEW_FINAL = new Set(['closed', 'cancelled']);
export const runSettled = (run: { state?: string }) => RUN_FINAL.has(String(run.state));

export class Runs extends RunsBase {
  /**
   * The run's events, oldest first, every page. With `follow`, keeps reading
   * until the run is final (the CLI's `runs logs --follow`). Each event comes
   * once; one that is stored late comes after the newer ones already returned.
   */
  async *logs(
    run: string,
    options: { cursor?: string; follow?: boolean; pollMs?: number } & Signal = {}
  ): AsyncGenerator<RunEvent> {
    const events = runEventReader(
      (cursor) =>
        this.core.request<RunEventsResponse>('runs.events.list', {
          path: { id: run },
          query: { cursor },
          signal: options.signal,
        }),
      options.cursor
    );
    yield* events.all();
    if (!options.follow) return;
    for (;;) {
      const current = await this.core.request<Run>('runs.get', {
        path: { id: run },
        signal: options.signal,
      });
      if (runSettled(current)) {
        yield* events.all();
        return;
      }
      await this.core.sleep(options.pollMs ?? 2_000, options.signal);
      yield* events.recent();
    }
  }

  /** The files of a run (all, or the given artifact paths), with their bytes. */
  async download(
    run: string,
    options: { paths?: string[] } & Signal = {}
  ): Promise<Array<{ path: string; content: Blob }>> {
    const listed = await this.core.request<RunArtifactsResponse>('runs.artifacts.list', {
      path: { id: run },
      signal: options.signal,
    });
    const wanted = options.paths?.length
      ? listed.data.filter((a) =>
          options.paths!.some((p) => a.path === p || a.path.startsWith(p.replace(/\/*$/, '/')))
        )
      : listed.data;
    const out: Array<{ path: string; content: Blob }> = [];
    for (const artifact of wanted) {
      const content = await this.core.request<Blob>(
        'runs.artifacts.get',
        { path: { id: run, path: artifact.path }, signal: options.signal },
        { binary: true }
      );
      out.push({ path: artifact.path, content });
    }
    return out;
  }
}

export class Experiments extends ExperimentsBase {
  async #ref(experiment: string, signal?: AbortSignal): Promise<ExperimentRef> {
    return this.core.request<ExperimentRef>('experiments.resolve', {
      path: { experimentId: experiment },
      signal,
    });
  }

  /** An experiment with its runs and scores. With `wait`, polls until it is final. */
  async get(experiment: string, options: Wait & Signal = {}): Promise<ExperimentDetail> {
    const { automationId } = await this.#ref(experiment, options.signal);
    const read = () =>
      this.core.request<ExperimentDetail>('automations.experiments.get', {
        path: { id: automationId, experimentId: experiment },
        signal: options.signal,
      });
    if (!options.wait) return read();
    return waitUntil(this.core, read, (e) => EXPERIMENT_FINAL.has(String(e.state)), options);
  }

  /** Stop an experiment's runs that have not finished. */
  async cancel(experiment: string, options: Signal = {}): Promise<unknown> {
    const { automationId } = await this.#ref(experiment, options.signal);
    return this.core.request('automations.experiments.cancel', {
      path: { id: automationId, experimentId: experiment },
      signal: options.signal,
    });
  }
}

export class DatasetsReviews extends DatasetsReviewsBase {
  /** The automation of a review, from the organization inbox. */
  async #automationOf(review: string, signal?: AbortSignal): Promise<string> {
    let cursor: string | undefined;
    do {
      const page = await this.core.request<DatasetReviewInboxList>('datasetReviewRequests.list', {
        query: { limit: 100, cursor, project: this.core.project },
        signal,
      });
      const found = page.data.find((r) => r.id === review);
      if (found) return found.automationId;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    throw new EigenPalNotFoundError({
      code: 'not_found',
      message: `No dataset review ${review}.`,
      hint: 'List the dataset reviews with datasets.reviews.list().',
      issues: [],
      requestId: '',
    });
  }

  #read(automation: string, review: string, signal?: AbortSignal) {
    return this.core.request<DatasetReviewDetail>('automations.datasetReviewRequests.get', {
      path: { id: automation, reviewId: review },
      signal,
    });
  }

  /** A dataset review: progress, decisions, notes. With `wait`, polls until it is closed. */
  async get(review: string, options: Wait & Signal = {}): Promise<DatasetReviewDetail> {
    const automation = await this.#automationOf(review, options.signal);
    const read = () => this.#read(automation, review, options.signal);
    if (!options.wait) return read();
    return waitUntil(this.core, read, (r) => REVIEW_FINAL.has(String(r.status)), options);
  }

  /** Comment on one example of a review (optionally on one field). */
  async comment(
    review: string,
    example: string,
    options: { text: string; field?: string } & Signal
  ): Promise<unknown> {
    const automation = await this.#automationOf(review, options.signal);
    const send = async () => {
      const detail = await this.#read(automation, review, options.signal);
      const item = detail.items.find((i) => i.exampleName === example || i.id === example);
      if (!item) {
        throw new EigenPalError(`Example ${example} is not in review ${review}.`, { status: 0 });
      }
      return this.core.request('automations.datasetReviewRequests.updateItem', {
        path: { id: automation, reviewId: review, itemId: item.id },
        body: {
          action: 'comment',
          comment: options.text,
          ...(options.field ? { fieldPath: options.field } : {}),
          expectedUpdatedAt: item.updatedAt,
        },
        signal: options.signal,
      });
    };
    try {
      return await send();
    } catch (error) {
      // Someone changed the example between the read and the write. A comment only adds,
      // so read it again once and send it for the example as it is now.
      if (error instanceof EigenPalConflictError) return send();
      throw error;
    }
  }

  /** Close a review; open decisions stay as they are. */
  async close(review: string, options: Signal = {}): Promise<DatasetReviewDetail> {
    const automation = await this.#automationOf(review, options.signal);
    return this.core.request<DatasetReviewDetail>('automations.datasetReviewRequests.update', {
      path: { id: automation, reviewId: review },
      body: { status: 'closed' },
      signal: options.signal,
    });
  }
}

// Omit the positional name from each transport separately, keeping SMTP and Resend fields.
type EmailServerOptions<T = EmailServerCreateBody> = T extends unknown ? Omit<T, 'name'> : never;

export class EmailServers extends EmailServersBase {
  /**
   * Create the server of this name, or update it (secrets are write-only). An update of the same
   * SMTP host keeps the stored `port` and `security` when they are left out; a new port that
   * usually goes with another `security` throws until you name that too.
   */
  async set(name: string, config: EmailServerOptions & Signal): Promise<EmailServer> {
    const { signal, ...fields } = config;
    let cursor: string | undefined;
    do {
      const page = await this.core.request<EmailServerList>('emailServers.list', {
        query: { limit: 100, cursor },
        signal,
      });
      const found = page.data.find((s) => s.name === name);
      if (found) {
        const { kept, problem } = keptSmtpConnection(found, fields);
        if (problem) throw new EigenPalError(problem, { status: 0 });
        return this.core.request<EmailServer>('emailServers.update', {
          path: { id: found.id },
          body: { ...fields, ...kept },
          signal,
        });
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return this.core.request<EmailServer>('emailServers.create', {
      body: { ...fields, name },
      signal,
    });
  }
}

export class Files extends FilesBase {
  /** Upload a file once; pass `{ $fileId: file.id }` as a run input, to as many runs as you like. */
  upload(
    file: FileInput | Uint8Array | ArrayBuffer,
    options: UploadOptions = {}
  ): Promise<UploadedFile> {
    return uploadFile(this.core, file, options);
  }
}

/**
 * One file for the anonymizer: a file input, or one with the name and folder
 * it gets in the batch (`relativePath` keeps the folder in the download).
 */
export type AnonymizeFile =
  FileInput | { file: FileInput; filename?: string; relativePath?: string };

/** Largest document the anonymizer takes. */
const ANONYMIZER_MAX_BYTES = 25 * 1024 * 1024;

/** Document states that end an anonymizer wait. */
const ANONYMIZER_SETTLED = new Set(['ready', 'reviewed', 'failed']);
/** Nothing in the batch is queued or anonymizing any more. */
export const batchSettled = (batch: AnonymizerBatch) =>
  batch.documents.every((d) => ANONYMIZER_SETTLED.has(String(d.status)));

/** Refuse files without a name, before the first one is sent. */
export function checkAnonymizerFiles(files: AnonymizeFile | AnonymizeFile[]): void {
  for (const [index, entry] of (Array.isArray(files) ? files : [files]).entries()) {
    const { file, filename } = Object(entry) as { file?: unknown; filename?: string };
    // The name beside a file is enough, but not beside raw bytes: those are no file input.
    if (isUnnamedFile(entry) || (isUnnamedFile(file) && !(filename && isFileInput(file))))
      throw unnamedFileError(`File ${index + 1}`);
  }
}

/** Upload files into a batch, one request each, in order (the order is their position). */
export async function addAnonymizerFiles(
  core: Core,
  batch: string,
  files: AnonymizeFile | AnonymizeFile[],
  signal?: AbortSignal
): Promise<AnonymizerDocument[]> {
  const list = Array.isArray(files) ? files : [files];
  checkAnonymizerFiles(files);
  const added: AnonymizerDocument[] = [];
  for (const entry of list) {
    const wrapped = !isFileInput(entry) && typeof entry === 'object' && entry && 'file' in entry;
    const { file, filename, relativePath } = wrapped
      ? (entry as { file: FileInput; filename?: string; relativePath?: string })
      : { file: entry as FileInput, filename: undefined, relativePath: undefined };
    const { blob, filename: inferred } = await resolveFileBlob(file);
    added.push(
      await sendFormWithFile(
        core,
        { blob, filename: filename ?? inferred, maxBytes: ANONYMIZER_MAX_BYTES },
        { ...(filename && { filename }), ...(relativePath && { relativePath }) },
        (form) =>
          core.request<AnonymizerDocument>('tools.anonymize.documents.create', {
            path: { batchId: batch },
            body: form,
            signal,
          }),
        signal
      )
    );
  }
  return added;
}

export class AnonymizeBatches extends AnonymizeBatchesBase {
  /**
   * A batch and its documents. With `wait`, polls until no document is queued
   * or anonymizing (each is then ready, reviewed or failed).
   */
  async get(batch: string, options: Wait & Signal = {}): Promise<AnonymizerBatch> {
    const read = () =>
      this.core.request<AnonymizerBatch>('tools.anonymize.batches.get', {
        path: { batchId: batch },
        signal: options.signal,
      });
    if (!options.wait) return read();
    return waitUntil(this.core, read, batchSettled, options);
  }

  /**
   * Add files to one of your batches. Each file is one request; a refused
   * file (413 `file_too_large`, 415 `unsupported_type`, 409 `batch_full`)
   * throws, and the files before it stay in the batch.
   */
  add(
    batch: string,
    files: AnonymizeFile | AnonymizeFile[],
    options: Signal = {}
  ): Promise<AnonymizerDocument[]> {
    return addAnonymizerFiles(this.core, batch, files, options.signal);
  }

  /**
   * The anonymized copies of a batch as one zip, reviewed ones only unless
   * `includeUnreviewed`; or one document's copy with `document`. Nothing
   * reviewed yet answers 409 `nothing_to_download` (`EigenPalConflictError`).
   */
  download(
    batch: string,
    options: { document?: string; includeUnreviewed?: boolean } & Signal = {}
  ): Promise<Blob> {
    if (options.document) {
      return this.core.request<Blob>(
        'tools.anonymize.documents.download',
        {
          path: { batchId: batch, documentId: options.document },
          query: options.includeUnreviewed ? { unreviewed: 'true' } : undefined,
          signal: options.signal,
        },
        { binary: true }
      );
    }
    return this.core.request<Blob>(
      'tools.anonymize.batches.download',
      {
        path: { batchId: batch },
        query: options.includeUnreviewed ? { include: 'unreviewed' } : undefined,
        signal: options.signal,
      },
      { binary: true }
    );
  }
}

export const RESOURCE_IMPLS: ResourceImpls = {
  AnonymizeBatchesResource: AnonymizeBatches,
  RunsResource: Runs,
  ExperimentsResource: Experiments,
  DatasetsReviewsResource: DatasetsReviews,
  EmailServersResource: EmailServers,
  FilesResource: Files,
};
