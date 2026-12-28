# Configuration

```ts
import { EigenPalClient } from '@eigenpal/sdk';

const client = new EigenPalClient({
  apiKey: process.env.EIGENPAL_API_KEY, // the default
  baseUrl: 'https://api.eigenpal.com', // or EIGENPAL_BASE_URL
  project: 'finance-ops', // or EIGENPAL_PROJECT
  timeoutMs: 60_000, // per request
  maxRetries: 3, // 429, 5xx and network errors
  multipartMaxBytes: 4.5 * 1024 * 1024, // larger run files are uploaded first; null keeps them inline
  defaultHeaders: { 'X-Trace-Id': '...' },
  fetch: globalThis.fetch, // your own `fetch`, for a proxy or tests
});
```

## API key

`apiKey` wins; without it the SDK reads `EIGENPAL_API_KEY`; with neither the constructor throws. Keep keys in an environment variable or a secret manager.

## Project

`project` is the CLI's `--project`: the project (slug or id) of `status()`, `release()`, `promote()`, `rollback()`, `releases.*`, and the project names are looked up in. Every method that takes a project also accepts `{ project }` for one call. A project route with no project throws before it sends anything.

## Base URL

`baseUrl` is the instance root: `https://api.eigenpal.com` (default), a self-hosted origin, or one ending in `/api` or `/api/v1`. Methods call `/v1/...` under it.

## Retries

Reads retry on 429, 5xx and network errors with backoff (`Retry-After` when the server sends it). Calls a lost answer may already have done (start a run, release, rollback, promote, upload, ask for a dataset review, send a test event or a test email) retry only when the server refused them: 429, or 503 with `Retry-After`.

## Waiting

These methods wait by default, and `wait: false` makes them answer at once:

- `run`, `eval` and `runs.rerun` wait until the run or the evaluation ends, or a run stops for a person.
- `release` waits until the release is made. From a branch, that includes going live. It also ends when it fails, or when a person must merge the request.
- `promote` waits until the request into the next environment is open. It also ends when it fails, or when there is nothing to promote. The version is not live there yet: a person merges the request first. To follow it until it is live, use the CLI: `eigenpal promote --wait`.

`runs.get`, `experiments.get`, `datasets.reviews.get`, `verification.get`, `anonymize` and `anonymizeBatches.get` wait with `wait: true`. `rollback` has no `wait`: the earlier build is live when it answers.

`timeoutMs` bounds a wait (default 30 minutes).

## Telemetry

Every request carries `X-Eigenpal-Sdk`, `X-Eigenpal-Sdk-Version`, `X-Eigenpal-Sdk-Runtime` and `X-Eigenpal-Sdk-Os`, and a `User-Agent` with the same facts. Override them with `defaultHeaders`.
