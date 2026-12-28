# Runs

The name of a workflow or agent belongs to a project. Set `project` on the client (or `EIGENPAL_PROJECT`), pass `{ project }` for one call, or write `project/name`. Only a project API key implies its project.

```ts
import { EigenPalClient } from '@eigenpal/sdk';

const client = new EigenPalClient({ project: 'finance-ops' });

const input = { language: 'en' };

// Start and wait for the outcome: the answer is the `Run`.
const run = await client.run('invoice-extract', { language: 'en', document: { path: './a.pdf' } });

// `tags` find the run again: in `runs.list({ tag })` and in webhook events.
await client.run('invoice-extract', input, { tags: ['order:1042'] });

// `wait: false` answers once it is queued, with `RunAccepted`.
const accepted = await client.run('invoice-extract', input, { wait: false });

// A released version: `name@1.4.0`, or `{ version: '^1.4' }`. Name the project too: `project/name`.
await client.run('finance-ops/invoice-extract@1.4.0', input);

// Read, wait, follow, download.
const again = await client.runs.get(run.id, { expand: 'steps' });
const done = await client.runs.get(run.id, { wait: true });
for await (const event of client.runs.logs(run.id, { follow: true })) console.log(event.type);
const files = await client.runs.download(run.id, { paths: ['output'] }); // [{ path, content: Blob }]

// List, rerun, cancel.
for await (const r of client.runs.list({ state: 'failed', limit: 50 })) console.log(r.id);
await client.runs.rerun(run.id);
await client.runs.cancel(run.id);
```

`state` is one of `queued`, `running`, `waiting` (a person must act), `succeeded`, `failed`, `cancelled`. A wait ends on a final state or `waiting`; out of time it throws `EigenPalTimeoutError` with the last record in `.record`.

To be told when a run ends and not wait for it, add a webhook in Studio: see [Receive run events with webhooks](https://docs.eigenpal.com/guides/outbound-webhooks). `client.webhooks` is something else: the webhooks that start a workflow.

## Failed runs

A failed run is an answer, not an exception. `error.code` says what went wrong; `reason` and `statusCode` are there when the workflow itself rejected the input. `client.runs.rerun` starts the same input again. The codes are in [Errors and recovery](https://docs.eigenpal.com/guides/errors).

```ts
if (run.state === 'failed') {
  console.error(run.id, run.error?.code, run.error?.reason, run.error?.message);
}
```

## Output files

A file that a workflow step made is `{ fileId, filename }` in the output of the run. Download the files with `runs.download`:

```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

for (const { path, content } of await client.runs.download(run.id, { paths: ['output'] })) {
  const target = `./runs/${run.id}/${path}`;
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, Buffer.from(await content.arrayBuffer()));
}
```

`paths` takes files or folders. In a workflow, `output/report` holds the files of the step `report`, and the last part of a path is the `fileId`, a dash and the filename. The files of an agent keep the paths the agent gave them, under `output/`. Without `paths` you also get the files the run was started with (`input/`), the files of its review (`expected/`) and, for an agent, the records of its work, such as `trace.jsonl`. The `fileId` belongs to the run, so `client.files.download` does not find it. A file made by another workflow that this one runs belongs to that other run: download it from there; `client.runs.get(run.id, { expand: ['steps'] })` names it under `childRuns`.

## Page through runs

`for await` reads every page. To read one page at a time, for example to go on later, keep `nextCursor`:

```ts
let cursor: string | undefined;
do {
  const page = await client.runs.list({ createdAfter: '2026-12-01', limit: 100, cursor });
  for (const r of page.items) console.log(r.id, r.state);
  cursor = page.nextCursor ?? undefined;
} while (cursor);
```

`limit` is the size of a page, at most 100. A date is an ISO 8601 date or time, or relative to now, such as `now-7d`. A run in a list has no `output`: read it with `client.runs.get`.

## Human reviews

```ts
for await (const waiting of client.reviews.list()) console.log(waiting.id);

// Correct one field of the first review that waits, then approve it.
const [waiting] = (await client.reviews.list()).items;
if (waiting) {
  const task = await client.reviews.get(waiting.id);
  const edited = await client.reviews.set(task.id, '/total', 1250, {
    expectedVersion: task.version,
    idempotencyKey: crypto.randomUUID(),
  });
  await client.reviews.approve(task.id, { expectedVersion: edited.version });
}
```

A field is named by its JSON pointer: `/total`, `/lines/0/amount`. Pass the value in the field's own type. `set` also confirms the field, and `approve` answers 409 until every field the review requires is confirmed. Every change raises the version of the task, so pass the one from the last answer; an older one answers 409.
