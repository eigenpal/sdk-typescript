# Runs

The name of a workflow or agent belongs to a project. Set `project` on the client (or `EIGENPAL_PROJECT`), pass `{ project }` for one call, or write `project/name`. Only a project API key implies its project.

```ts
// Start and wait for the outcome: the answer is the `Run`.
const run = await client.run('invoice-extract', { language: 'en', document: { path: './a.pdf' } });

// `wait: false` answers once it is queued, with `RunAccepted`.
const accepted = await client.run('invoice-extract', input, { wait: false });

// A released version: `name@1.4.0`, or `{ version: '^1.4' }`. Name the project too: `project/name`.
await client.run('finance-ops/invoice-extract@1.4.0', input);

// Read, wait, follow, download.
const again = await client.runs.get(run.id, { expand: 'steps' });
const done = await client.runs.get(run.id, { wait: true });
for await (const event of client.runs.logs(run.id, { follow: true })) console.log(event.type);
const files = await client.runs.download(run.id); // [{ path, content: Blob }]

// List, rerun, cancel.
for await (const r of client.runs.list({ state: 'failed', limit: 50 })) console.log(r.id);
await client.runs.rerun(run.id);
await client.runs.cancel(run.id);
```

`state` is one of `queued`, `running`, `waiting` (a person must act), `succeeded`, `failed`, `cancelled`. A wait ends on a final state or `waiting`; out of time it throws `EigenPalTimeoutError` with the last record in `.record`.

## Human reviews

```ts
for await (const task of client.reviews.list()) console.log(task.id);
await client.reviews.set(task.id, 'total', '1250.00', { expectedVersion: 3, idempotencyKey: 'k1' });
await client.reviews.approve(task.id, { expectedVersion: 4 });
```
