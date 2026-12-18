<p align="center">
  <a href="https://www.eigenpal.com">
    <img src="https://raw.githubusercontent.com/eigenpal/cli/main/readme-logo.svg" alt="EigenPal" width="320" height="90" />
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@eigenpal/sdk"><img src="https://img.shields.io/npm/v/@eigenpal/sdk?style=flat-square&color=1E8E1E" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@eigenpal/sdk"><img src="https://img.shields.io/npm/dm/@eigenpal/sdk?style=flat-square&color=1E8E1E" alt="Monthly npm downloads" /></a>
  <a href="https://github.com/eigenpal/sdk-typescript/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-1E8E1E?style=flat-square&color=1E8E1E" alt="Apache 2.0 license" /></a>
  <a href="https://docs.eigenpal.com/sdks/typescript"><img src="https://img.shields.io/badge/Docs-1E8E1E?style=flat-square&color=1E8E1E" alt="TypeScript SDK documentation" /></a>
</p>

# EigenPal TypeScript SDK

Run, evaluate and release EigenPal automations from TypeScript. The SDK shares routes with the CLI. For example, `client.runs.get(run)` corresponds to `eigenpal runs get <run>`. [Inspect triggers and deliveries](./docs/automations.md#inspect-triggers-and-deliveries) for both workflows and agents.

## Install

```bash
npm i @eigenpal/sdk
```

Requires a TypeScript-aware runtime: Bun, Deno, Node 22+ (native TS), `tsx`, Next.js, Vite, or any modern bundler. Get an API key in Studio under **Settings > API Keys**.

## Quick start

```ts
import { EigenPalClient } from '@eigenpal/sdk';

// EIGENPAL_API_KEY and EIGENPAL_PROJECT come from the environment.
const client = new EigenPalClient({ project: 'finance-ops' });

// Waits for the outcome, as `eigenpal run` does.
const run = await client.run('invoice-extract', { document: { path: './invoice.pdf' } });
console.log(run.state, run.output);

// Lists answer a page; `for await` walks every page.
for await (const r of client.runs.list({ state: 'failed' })) console.log(r.id);

// Release what is live as the next minor version.
await client.release('minor', { notes: 'Higher limit' });
```

A failed run is data (`state: 'failed'`), not an exception. Exceptions are transport and API errors (`EigenPalError`, with the server's `code` and `hint`) and a wait that ran out (`EigenPalTimeoutError`, with the last record in `.record`).

## Time units

Every time in this SDK is in milliseconds and is named `timeoutMs`: per request on the client, per wait on a method.

## Guides

- [Configuration](./docs/configuration.md): API key, base URL, project, timeouts, retries.
- [Automations](./docs/automations.md): automations, status, release, promote, rollback.
- [Runs](./docs/runs.md): run, wait, logs, download, rerun, cancel.
- [Evaluation](./docs/evaluation.md): eval, experiments, dataset reviews.
- [Files](./docs/files.md): file inputs and uploads.
- [Errors](./docs/errors.md): the error classes.
- [Reference](./docs/reference.md): every method, generated from the API and the CLI.
- [Migrating from 0.x](./docs/migration.md).

Anything in the [API reference](https://docs.eigenpal.com/api-reference) without a method is one call away: `client.api('GET', '/v1/runs/exec_123/scores')`.

## License

Apache-2.0
