/**
 * `files.upload`: the upload protocol (multipart form, presigned PUT,
 * presigned multipart, app-chunked), every step an operation of the table.
 * Hand-written; moved from 0.x `resources/files.ts`.
 */
import type { Core } from './core.js';
import { EigenPalError } from './errors.js';
import type { FileUploadNegotiation, File as UploadedFile } from './generated/types.gen.js';
import {
  byteViewToArrayBuffer,
  destroyUnreadNodeReadable,
  ensureNodeReadableFullySent,
  isNodeReadableStream,
  toPutBody,
  type StreamableRequestInit,
} from './lib/fetch-body.js';
import {
  isFileDescriptor,
  isFileInput,
  isPathFileInput,
  isReadStream,
  isStreamFactoryFileInput,
  isUnnamedFile,
  resolveFileBlob,
  statUploadSize,
  unnamedFileError,
  type FileInput,
} from './lib/files.js';
import {
  annotateHttpChunkedCompleteFailure,
  ChunkUploadHttpError,
  shouldAbortHttpChunkedUploadSession,
  uploadHttpChunks,
} from './lib/upload-app-chunked.js';
import { multipartFileByteBudget } from './lib/upload-limits.js';
import {
  annotateMultipartCompleteFailure,
  annotatePresignedPutCompleteFailure,
  filterStorageHeaders,
  PartUploadHttpError,
  shouldAbortMultipartUploadSession,
  shouldAbortPresignedPutUploadSession,
  uploadPresignedMultipartParts,
  type ListedUploadPart,
} from './lib/upload-presigned-multipart.js';

type SignalOptions = { signal?: AbortSignal };
export type UploadOptions = SignalOptions & {
  /** Required only when `file` is a nameless Blob. */
  filename?: string;
  /**
   * Tenant-scoped idempotency key for upload-session creation. Generated when
   * omitted so SDK retries of a lost create response reuse the same reservation.
   */
  idempotencyKey?: string;
  /**
   * Optional lifecycle marker. Pass `run_input` for automatic `client.run`
   * pre-uploads so the server can retain them for retries and reap them after 24 hours.
   * Explicit `files.upload` callers should omit this (durable reusable file).
   */
  purpose?: 'run_input';
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
};

const UPLOAD_ABORT_CLEANUP_TIMEOUT_MS = 10_000;

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `upload_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export type UploadableFile = FileInput | Uint8Array | ArrayBuffer;

/** Upload one file and answer its record; pass `{ $fileId: file.id }` as a run input. */
export async function uploadFile(
  core: Core,
  file: UploadableFile,
  options: UploadOptions = {}
): Promise<UploadedFile> {
  const signal = options.signal;
  const source = await resolveUploadableSource(file, options.filename);
  return sendSource(core, source, options, {
    stored: (uploadId) =>
      core.request<UploadedFile>('files.uploads.complete', {
        path: { uploadId },
        body: {},
        signal,
      }),
    // `multipart`: small files go as one form to POST /v1/files.
    fits: async () => {
      const form = new FormData();
      form.append('file', await source.asBlob(), source.filename);
      if (options.purpose) form.append('purpose', options.purpose);
      const uploaded = await core.request<UploadedFile>('files.create', { body: form, signal });
      options.onProgress?.(source.size, source.size);
      return uploaded;
    },
  });
}

/**
 * Send a form with one file to a route that takes the file as `file` or, when it does not fit in
 * one request to this server (EigenPal Cloud takes 4.5 MB), as the `uploadId` of an upload session
 * that is sent but not completed. The server says which: a server without a request limit, and one
 * that does not know `uploadId` here, get the file in the request.
 */
export async function sendFormWithFile<T>(
  core: Core,
  file: { blob: Blob; filename: string; maxBytes: number },
  fields: Record<string, string>,
  send: (form: FormData) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  const { blob, filename, maxBytes } = file;
  const formOf = (extra: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ ...fields, ...extra })) form.append(name, value);
    return form;
  };
  const inRequest = () => {
    const form = formOf({});
    form.append('file', blob, filename);
    return send(form);
  };
  // Over the route's own limit there is nothing to gain from an upload.
  if (blob.size <= multipartFileByteBudget()! || blob.size > maxBytes) return inRequest();

  const uploadId = await uploadTemporaryFile(core, blob, filename, signal);
  if (uploadId === null) return inRequest();
  try {
    return await send(formOf({ uploadId, filename }));
  } catch (error) {
    await abortUpload(core, uploadId);
    // What servers up to 1.2 answer: they do not know `uploadId` on this route.
    if (error instanceof EigenPalError && error.status === 400 && error.message === 'Missing file')
      return inRequest();
    throw error;
  }
}

/** Document types the upload route knows by their extension. */
const KNOWN_EXTENSIONS = new Set(
  'pdf docx pptx xlsx txt csv tsv md markdown json html htm xml yaml yml eml'.split(' ')
);
/** Text files it does not know: they are uploaded as `text/plain`. */
const PLAIN_TEXT_EXTENSIONS = new Set(['text', 'log', 'jsonl', 'ndjson']);
const TEXT_TYPE = /^(text\/|application\/(xml|yaml|x-ndjson)\b)/i;

/**
 * Send a file to storage without completing the session, so it never becomes a file of the
 * organization, and answer its `uploadId`; null when the server takes the file in one request. The
 * session does not get the file's name, only its type.
 */
async function uploadTemporaryFile(
  core: Core,
  blob: Blob,
  filename: string,
  signal?: AbortSignal
): Promise<string | null> {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase() ?? '';
  const known = KNOWN_EXTENSIONS.has(extension);
  const plain = !known && (PLAIN_TEXT_EXTENSIONS.has(extension) || TEXT_TYPE.test(blob.type));
  const source = await resolveUploadableSource(
    plain ? new Blob([blob], { type: 'text/plain' }) : blob,
    known ? `document.${extension}` : plain ? 'document.txt' : 'document'
  );
  return sendSource<string | null>(
    core,
    source,
    { signal },
    {
      stored: async (uploadId) => uploadId,
      fits: async () => null,
    }
  );
}

const abortUpload = (core: Core, uploadId: string) =>
  core
    .request('files.uploads.abort', {
      path: { uploadId },
      signal: AbortSignal.timeout(UPLOAD_ABORT_CLEANUP_TIMEOUT_MS),
    })
    .catch(() => undefined);

/** Send the bytes the way the server says. `stored` ends a session whose bytes are in storage. */
async function sendSource<T>(
  core: Core,
  source: ResolvedUploadSource,
  options: UploadOptions,
  end: { stored: (uploadId: string) => Promise<T>; fits: () => Promise<T> }
): Promise<T> {
  const signal = options.signal;
  const negotiation = await core.request<FileUploadNegotiation>('files.uploads.create', {
    body: {
      filename: source.filename,
      contentType: source.contentType,
      size: source.size,
      idempotencyKey: options.idempotencyKey ?? newIdempotencyKey(),
      ...(options.purpose ? { purpose: options.purpose } : {}),
    },
    signal,
  });
  const abort = (uploadId: string) => abortUpload(core, uploadId);

  if (negotiation.transport === 'presigned_multipart') {
    if (!source.replayable) throw new Error(ONE_SHOT('multipart'));
    const uploadId = negotiation.uploadId;
    let partsReady = false;
    try {
      await uploadPresignedMultipartParts({
        partCount: negotiation.partCount,
        partSizeBytes: negotiation.partSizeBytes,
        totalSize: source.size,
        signal,
        onProgress: options.onProgress,
        listParts: async () =>
          (
            await core.request<{ parts?: ListedUploadPart[] }>('files.uploads.parts.list', {
              path: { uploadId },
              signal,
            })
          ).parts ?? [],
        presignPart: (partNumber) =>
          core.request<{ url: string; headers?: Record<string, string>; partSizeBytes: number }>(
            'files.uploads.parts.presign',
            { path: { uploadId }, body: { partNumber }, signal }
          ),
        putPart: async ({ url, headers, start, length }) => {
          const body = await source.openPart(start, length);
          const response = await putStorage(
            url,
            headers,
            body,
            signal,
            source.stripContentLength,
            length
          );
          if (!response.ok) throw new PartUploadHttpError(response.status);
        },
      });
      partsReady = true;
      return await end.stored(uploadId);
    } catch (error) {
      if (shouldAbortMultipartUploadSession({ partsReady })) {
        await abort(uploadId);
        throw error;
      }
      throw annotateMultipartCompleteFailure(uploadId, error);
    }
  }

  if (negotiation.transport === 'http_chunked') {
    if (!source.replayable) throw new Error(ONE_SHOT('chunked'));
    const uploadId = negotiation.uploadId;
    let chunksReady = false;
    try {
      await uploadHttpChunks({
        chunkCount: negotiation.chunkCount,
        chunkSizeBytes: negotiation.chunkSizeBytes,
        totalSize: source.size,
        signal,
        onProgress: options.onProgress,
        putChunk: async ({ chunkIndex, start, length }) => {
          const body = await source.openPart(start, length);
          try {
            await core.request('files.uploads.chunks.put', {
              path: { uploadId, chunkIndex: String(chunkIndex) },
              body: await toBlob(body),
              headers: { 'Content-Type': 'application/octet-stream' },
              signal,
            });
          } catch (error) {
            if (error instanceof EigenPalError) throw new ChunkUploadHttpError(error.status);
            throw error;
          }
        },
      });
      chunksReady = true;
      return await end.stored(uploadId);
    } catch (error) {
      if (shouldAbortHttpChunkedUploadSession({ chunksReady })) {
        await abort(uploadId);
        throw error;
      }
      throw annotateHttpChunkedCompleteFailure(uploadId, error);
    }
  }

  if (negotiation.transport === 'presigned_put') {
    const uploadId = negotiation.uploadId;
    let putReady = false;
    try {
      const body = await source.openPart(0, source.size);
      const response = await putStorage(
        negotiation.url,
        (negotiation.headers ?? {}) as Record<string, string>,
        body,
        signal,
        source.stripContentLength,
        source.size
      );
      if (!response.ok)
        throw new Error(`Storage upload failed (${response.status}); retry the upload`);
      putReady = true;
      options.onProgress?.(source.size, source.size);
    } catch (error) {
      if (shouldAbortPresignedPutUploadSession({ putReady })) await abort(uploadId);
      throw error;
    }
    try {
      return await end.stored(uploadId);
    } catch (error) {
      throw annotatePresignedPutCompleteFailure(uploadId, error);
    }
  }

  return end.fits();
}

const ONE_SHOT = (kind: string) =>
  `Cannot resume a ${kind} upload from a one-shot stream. Pass a file path, Blob, or a reusable stream factory.`;

async function toBlob(body: BodyInit): Promise<Blob | BodyInit> {
  if (body instanceof Blob || body instanceof ArrayBuffer) return body;
  return new Response(body).blob();
}
type ResolvedUploadSource = {
  filename: string;
  contentType: string;
  size: number;
  replayable: boolean;
  stripContentLength: boolean;
  openPart: (start: number, length: number) => Promise<BodyInit>;
  asBlob: () => Promise<Blob>;
};

async function resolveUploadableSource(
  file: UploadableFile,
  filenameOption?: string
): Promise<ResolvedUploadSource> {
  // A Node stream without a path cannot be uploaded even with a name: that is said below.
  if (!filenameOption && isUnnamedFile(file) && !isReadStream(file)) {
    throw unnamedFileError('The file');
  }
  if (file instanceof Uint8Array) {
    const filename = filenameOption!;
    return {
      filename,
      contentType: 'application/octet-stream',
      size: file.byteLength,
      replayable: true,
      stripContentLength: false,
      openPart: async (start, length) =>
        byteViewToArrayBuffer(file.subarray(start, start + length)),
      asBlob: async () => new Blob([file as BlobPart]),
    };
  }
  if (file instanceof ArrayBuffer) {
    const filename = filenameOption!;
    const bytes = new Uint8Array(file);
    return {
      filename,
      contentType: 'application/octet-stream',
      size: bytes.byteLength,
      replayable: true,
      stripContentLength: false,
      openPart: async (start, length) =>
        byteViewToArrayBuffer(bytes.subarray(start, start + length)),
      asBlob: async () => new Blob([bytes as BlobPart]),
    };
  }

  if (!isFileInput(file)) {
    throw new Error("Not a file. Pass { path }, a Blob or File, or toFile(bytes, 'invoice.pdf').");
  }

  if (typeof Blob !== 'undefined' && file instanceof Blob) {
    const filename =
      filenameOption ??
      (typeof File !== 'undefined' && file instanceof File ? file.name : undefined);
    if (!filename) throw unnamedFileError('The file');
    return {
      filename,
      contentType: file.type || 'application/octet-stream',
      size: file.size,
      replayable: true,
      stripContentLength: true,
      openPart: async (start, length) => file.slice(start, start + length),
      asBlob: async () => file,
    };
  }

  if (isPathFileInput(file) || hasNodePath(file)) {
    const filePath = isPathFileInput(file) ? file.path : (file as { path: string }).path;
    const meta = await statUploadSize(file);
    const filename = filenameOption || meta.filename;
    return {
      filename,
      contentType: meta.contentType,
      size: meta.size,
      replayable: true,
      stripContentLength: false,
      openPart: async (start, length) => {
        if (length === 0) return byteViewToArrayBuffer(new Uint8Array());
        const { createReadStream } = await import('node:fs');
        return toPutBody(
          createReadStream(filePath, {
            start,
            end: start + length - 1,
          })
        );
      },
      asBlob: async () => (await resolveFileBlob(file)).blob,
    };
  }

  if (isStreamFactoryFileInput(file)) {
    return {
      filename: filenameOption || file.filename,
      contentType: file.mimeType || 'application/octet-stream',
      size: file.size,
      replayable: true,
      stripContentLength: false,
      openPart: async (start, length) => {
        const part = file.open(start, length);
        if (part instanceof Uint8Array) return byteViewToArrayBuffer(part);
        if (isNodeReadableStream(part)) return toPutBody(part);
        return part;
      },
      asBlob: async () => (await resolveFileBlob(file)).blob,
    };
  }

  if (isFileDescriptor(file)) {
    const filename = filenameOption || file.filename;
    const type = file.mimeType || 'application/octet-stream';
    if (typeof Blob !== 'undefined' && file.content instanceof Blob) {
      const blob = file.content;
      return {
        filename,
        contentType: type,
        size: blob.size,
        replayable: true,
        stripContentLength: true,
        openPart: async (start, length) => blob.slice(start, start + length),
        asBlob: async () => blob,
      };
    }
    const bytes =
      file.content instanceof ArrayBuffer
        ? new Uint8Array(file.content)
        : new Uint8Array(
            (file.content as ArrayBufferView).buffer,
            (file.content as ArrayBufferView).byteOffset,
            (file.content as ArrayBufferView).byteLength
          );
    return {
      filename,
      contentType: type,
      size: bytes.byteLength,
      replayable: true,
      stripContentLength: false,
      openPart: async (start, length) =>
        byteViewToArrayBuffer(bytes.subarray(start, start + length)),
      asBlob: async () => new Blob([bytes as BlobPart], { type }),
    };
  }

  throw new Error(
    'Cannot upload a one-shot stream. Pass a file path, Blob, or a reusable stream factory.'
  );
}

function hasNodePath(file: FileInput): file is FileInput & { path: string } {
  return typeof (file as { path?: unknown }).path === 'string';
}

async function putStorage(
  url: string,
  headers: Record<string, string>,
  body: BodyInit,
  signal: AbortSignal | undefined,
  stripContentLength: boolean,
  expectedByteLength?: number
): Promise<Response> {
  const stream = isNodeReadableStream(body);
  const init: StreamableRequestInit = {
    method: 'PUT',
    headers: filterStorageHeaders(headers, stripContentLength && !stream),
    body,
    signal,
    ...(stream ? { duplex: 'half' as const } : {}),
  };
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (stream) destroyUnreadNodeReadable(body as NodeJS.ReadableStream);
    throw error;
  }
  if (stream) {
    await ensureNodeReadableFullySent(body as NodeJS.ReadableStream, expectedByteLength);
  }
  return response;
}
