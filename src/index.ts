/**
 * The official TypeScript SDK for the EigenPal API. See `docs/reference.md` for routes
 * and matching CLI commands.
 *
 * ```ts
 * import { EigenPalClient } from '@eigenpal/sdk';
 *
 * const client = new EigenPalClient({ project: 'finance-ops' });
 * const run = await client.run('invoice-extract', { document: { path: './invoice.pdf' } });
 * console.log(run.state, run.output);
 * ```
 */
export {
  EigenPalClient,
  type AnonymizeOptions,
  type EigenPalOptions,
  type EvalOptions,
  type LifecycleOptions,
  type RunInput,
  type RunOptions,
} from './client.js';
export {
  EigenPalAuthError,
  EigenPalConflictError,
  EigenPalError,
  EigenPalForbiddenError,
  EigenPalNotFoundError,
  EigenPalPayloadTooLargeError,
  EigenPalRateLimitError,
  EigenPalServerError,
  EigenPalTimeoutError,
  EigenPalValidationError,
} from './errors.js';
// The types a caller meets, named one by one (generated: what the methods take and return).
export type * from './generated/public.gen.js';
export { toFile } from './lib/files.js';
export type {
  FileDescriptor,
  FileInput,
  NodeReadableStream,
  PathFileInput,
  StreamFactoryFileInput,
} from './lib/files.js';
export type { Page, PagePromise } from './page.js';
export type {
  AnonymizeBatches,
  AnonymizeFile,
  DatasetsReviews,
  EmailServers,
  Experiments,
  Files,
  Runs,
} from './resources.js';
export type { UploadOptions } from './upload-file.js';
