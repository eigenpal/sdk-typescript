# Configuration

```ts
new EigenPalClient({
  apiKey: process.env.EIGENPAL_API_KEY, // the default
  baseUrl: 'https://api.eigenpal.com', // or EIGENPAL_BASE_URL
  project: 'finance-ops', // or EIGENPAL_PROJECT
  timeoutMs: 60_000, // per request
  maxRetries: 3, // 429, 5xx and network errors
  multipartMaxBytes: 4.5 * 1024 * 1024, // larger run files are uploaded first; null keeps them inline
  defaultHeaders: { 'X-Trace-Id': '...' },
  fetch: customFetch, // tests
});
```

## API key

`apiKey` wins; without it the SDK reads `EIGENPAL_API_KEY`; with neither the constructor throws. Keep keys in an environment variable or a secret manager.

## Project

`project` is the CLI's `--project`: the project (slug or id) of `status()`, `release()`, `promote()`, `rollback()`, `releases.*`, and the project names are looked up in. Every method that takes a project also accepts `{ project }` for one call. A project route with no project throws before it sends anything.

## Base URL

`baseUrl` is the instance root: `https://api.eigenpal.com` (default), a self-hosted origin, or one ending in `/api` or `/api/v1`. Methods call `/v1/...` under it.

## Retries

Reads retry on 429, 5xx and network errors with backoff (`Retry-After` when the server sends it). Calls a lost answer may already have done (start a run, release, rollback, promote, upload) retry only when the server refused them: 429, or 503 with `Retry-After`.

## Waiting

A method waits exactly when its CLI command waits: `run`, `eval`, `release`, `rollback` and `runs.rerun` wait by default (`wait: false` answers at once); `runs.get`, `experiments.get` and `datasets.reviews.get` wait with `wait: true`; `promote` answers once the request is open. `timeoutMs` bounds a wait (default 30 minutes).

## Telemetry

Every request carries `X-Eigenpal-Sdk`, `X-Eigenpal-Sdk-Version`, `X-Eigenpal-Sdk-Runtime` and `X-Eigenpal-Sdk-Os`, and a `User-Agent` with the same facts. Override them with `defaultHeaders`.
