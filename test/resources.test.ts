import { describe, expect, test } from 'bun:test';
import {
  EigenPalClient,
  EigenPalConflictError,
  EigenPalError,
  EigenPalTimeoutError,
  type RunEvent,
} from '../src';

type Call = { method: string; path: string; query: URLSearchParams; body: any };

/** A client whose requests `answer` decides; every request is recorded. */
function clientAnswering(answer: (call: Call) => unknown, maxRetries = 0, timeoutMs?: number) {
  const calls: Call[] = [];
  const client = new EigenPalClient({
    apiKey: 'test-key',
    baseUrl: 'http://sdk.test',
    maxRetries,
    timeoutMs,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const text = await request.text();
      const call = {
        method: request.method,
        path: url.pathname,
        query: url.searchParams,
        body: text ? JSON.parse(text) : undefined,
      };
      calls.push(call);
      const result = answer(call);
      return result instanceof Response ? result : Response.json(result);
    },
  });
  return { client, calls };
}

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
const step = (id: string, seconds: number): RunEvent => ({
  id,
  type: 'step.output',
  timestamp: at(seconds),
});

/**
 * The events route: newer than `cursor`, in time order, `pageSize` at most and never splitting a
 * timestamp. `reads[i]` is what is stored when the run's state is read for the i-th time.
 */
function runServer(reads: Array<{ state: string; events: RunEvent[] }>, pageSize = 1000) {
  let now = 0;
  return clientAnswering(({ path, query }) => {
    const read = reads[Math.min(now, reads.length - 1)]!;
    if (!path.endsWith('/events')) {
      now++;
      return { id: 'exec_1', state: reads[Math.min(now, reads.length - 1)]!.state };
    }
    const cursor = query.get('cursor');
    const newer = read.events
      .filter((e) => !cursor || e.timestamp > cursor)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    let data = newer.slice(0, pageSize);
    if (newer.length > pageSize) data = data.filter((e) => e.timestamp < data.at(-1)!.timestamp);
    return { data, nextCursor: newer.length > data.length ? data.at(-1)!.timestamp : null };
  });
}

async function follow(client: EigenPalClient, options: { cursor?: string } = {}) {
  const out: string[] = [];
  for await (const e of client.runs.logs('exec_1', { follow: true, pollMs: 0, ...options }))
    out.push(e.id ?? e.type);
  return out;
}

test('waiting for a run reads the same parts of it every time', async () => {
  const waiting = () => {
    const states = ['running', 'running', 'succeeded'];
    const made = clientAnswering(() => ({ id: 'exec_1', state: states.shift() }));
    const { core } = made.client as unknown as { core: { sleep: () => Promise<void> } };
    core.sleep = async () => {};
    return { ...made, asked: () => made.calls.map((c) => `${c.method} ${c.query}`) };
  };

  const read = waiting();
  await read.client.runs.get('exec_1', { expand: ['steps', 'input'], wait: true });
  expect(read.asked()).toEqual(Array(3).fill('GET expand=steps&expand=input'));

  // The version of a rerun is not a question about the run.
  const rerun = waiting();
  await rerun.client.runs.rerun('exec_1', { version: 'original' });
  expect(rerun.asked()).toEqual(['POST version=original', 'GET ', 'GET ']);
});

describe('runs.logs with follow', () => {
  test('a finished run gives each event once', async () => {
    const events = [
      { type: 'created', timestamp: at(0), status: 'succeeded' },
      step('a', 1),
      { type: 'succeeded', timestamp: at(2), status: 'succeeded' },
    ];
    const { client } = runServer([{ state: 'succeeded', events }]);
    expect(await follow(client)).toEqual(['created', 'a', 'succeeded']);
  });

  test('a running run gives each event once, also when its status changes and times are shared', async () => {
    const created = (status: string) => ({ type: 'created', timestamp: at(0), status });
    const review = (taskId: string) => ({
      type: 'human_review.created',
      timestamp: at(3),
      metadata: { taskId },
    });
    const { client } = runServer([
      { state: 'queued', events: [created('queued')] },
      { state: 'running', events: [created('running'), step('a', 3)] },
      {
        state: 'running',
        events: [created('running'), step('a', 3), step('b', 3), review('r1'), review('r2')],
      },
      {
        // It ended between two polls, with output that never showed while it ran.
        state: 'succeeded',
        events: [
          created('succeeded'),
          step('a', 3),
          step('b', 3),
          review('r1'),
          review('r2'),
          step('c', 40),
          { type: 'succeeded', timestamp: at(41), status: 'succeeded' },
        ],
      },
    ]);
    expect(await follow(client)).toEqual([
      'created',
      'a',
      'b',
      'human_review.created',
      'human_review.created',
      'c',
      'succeeded',
    ]);
  });

  test('output stored late is not lost, and the last read takes every page', async () => {
    const late = [step('late', 5), step('very-late', 1)];
    const tail = Array.from({ length: 7 }, (_, i) => step(`t${i}`, 50 + i));
    const { client } = runServer(
      [
        { state: 'running', events: [step('a', 0), step('b', 12)] },
        { state: 'running', events: [step('a', 0), late[0]!, step('b', 12)] },
        { state: 'succeeded', events: [step('a', 0), ...late, step('b', 12), ...tail] },
      ],
      3
    );
    const got = await follow(client);
    expect(got.slice(0, 4)).toEqual(['a', 'b', 'late', 'very-late']);
    expect(got.slice(4)).toEqual(tail.map((e) => e.id!));
  });

  test('a step that runs again keeps its ids, and each of its events is given', async () => {
    const started = (seconds: number) => step('step:1:started', seconds);
    const { client } = runServer([
      { state: 'running', events: [started(0)] },
      { state: 'running', events: [step('step:1:waiting', 5), started(4)] },
      { state: 'succeeded', events: [started(30), step('step:1:success', 31)] },
    ]);
    expect(await follow(client)).toEqual([
      'step:1:started',
      'step:1:started',
      'step:1:waiting',
      'step:1:started',
      'step:1:success',
    ]);
  });

  test('output of a failed try is not given again when the run is tried again', async () => {
    const tried = [step('out:step_1~0:1:0', 1), step('out:step_1:1:0', 40)];
    const { client } = runServer([
      { state: 'running', events: [step('out:step_1:1:0', 1)] },
      { state: 'running', events: tried },
      { state: 'succeeded', events: tried },
    ]);
    expect(await follow(client)).toEqual(['out:step_1:1:0', 'out:step_1:1:0']);
  });

  test('steps named with a tilde and a number are different steps', async () => {
    const row = (n: number) => `exec_1:item~${n}:root`;
    // What the earlier try printed, before it moved to "~0", at another time than the new output.
    const before = [1, 2].map((n) => step(`out:${row(n)}:1:0`, 1));
    const fresh = [
      ...[1, 2].map((n) => step(`step:${row(n)}:started`, 5)),
      ...[1, 2].map((n) => step(`out:${row(n)}:1:0`, 5)),
    ];
    const after = [...[1, 2].map((n) => step(`out:${row(n)}~0:1:0`, 1)), ...fresh];
    const { client } = runServer([
      { state: 'running', events: before },
      { state: 'running', events: after },
      { state: 'succeeded', events: after },
    ]);
    expect(await follow(client)).toEqual([...before, ...fresh].map((e) => e.id!));
  });

  test('polls read from near the newest event, and nothing before the cursor of the caller', async () => {
    const events = [step('old', 0), step('a', 30), step('b', 60)];
    const { client, calls } = runServer([
      { state: 'running', events },
      { state: 'running', events },
      { state: 'succeeded', events },
    ]);
    expect(await follow(client, { cursor: at(20) })).toEqual(['a', 'b']);
    const cursors = calls
      .filter((c) => c.path.endsWith('/events'))
      .map((c) => c.query.get('cursor'));
    expect(cursors).toEqual([at(20), at(50), at(20)]);
  });
});

describe('the wait of a run start', () => {
  for (const [requestMs, waitMs, held] of [
    [60_000, undefined, 30],
    [10_000, undefined, 5],
    [60_000, 3_000, 3],
    [60_000, 500, undefined],
    [1_000, undefined, undefined],
  ] as const)
    test(`request ${requestMs} ms, wait ${waitMs} ms: the server holds it ${held} s`, async () => {
      let clock = 0;
      const { client, calls } = clientAnswering(
        ({ method, body }) => {
          if (method === 'POST') clock += (body.wait ?? 0) * 1000;
          return { id: 'exec_1', state: 'running' };
        },
        0,
        requestMs
      );
      const { core } = client as unknown as {
        core: { now: () => number; sleep: (ms: number) => Promise<void> };
      };
      core.now = () => clock;
      core.sleep = async (ms) => void (clock += ms);

      const error = await client.run('invoice', {}, { timeoutMs: waitMs }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(EigenPalTimeoutError);
      expect((error as EigenPalTimeoutError).record).toMatchObject({ id: 'exec_1' });
      expect(calls[0]!.body.wait).toBe(held);
      // The hold and the pauses between polls count as waiting.
      if (waitMs !== undefined) expect(clock).toBe(waitMs);
    });
});

describe('datasets.reviews.comment', () => {
  const stale = () =>
    Response.json({ code: 'item_stale', message: 'Changed', issues: [] }, { status: 409 });

  /** A review whose example was last changed at `versions[n]` on the n-th read. */
  function reviewServer(versions: string[], stored: string) {
    let reads = 0;
    return clientAnswering(({ method, path, body }) => {
      if (path === '/v1/dataset-review-requests')
        return { data: [{ id: 'drr_1', automationId: 'auto_1' }], nextCursor: null };
      if (method === 'GET') {
        const updatedAt = versions[Math.min(reads++, versions.length - 1)];
        return { id: 'drr_1', items: [{ id: 'item_1', exampleName: 'eur', updatedAt }] };
      }
      if (!body.expectedUpdatedAt) return new Response('{"issues":[]}', { status: 400 });
      return body.expectedUpdatedAt === stored ? { id: 'item_1' } : stale();
    });
  }
  const sent = (calls: Call[]) => calls.filter((c) => c.method === 'PATCH').map((c) => c.body);

  test('names the version of the example it read', async () => {
    const { client, calls } = reviewServer([at(1)], at(1));
    await client.datasets.reviews.comment('drr_1', 'eur', { text: 'VAT?', field: 'total' });
    expect(sent(calls)).toEqual([
      { action: 'comment', comment: 'VAT?', fieldPath: 'total', expectedUpdatedAt: at(1) },
    ]);
  });

  test('reads a changed example again once, then says so', async () => {
    const changed = reviewServer([at(1), at(2)], at(2));
    await changed.client.datasets.reviews.comment('drr_1', 'eur', { text: 'VAT?' });
    expect(sent(changed.calls).map((b) => b.expectedUpdatedAt)).toEqual([at(1), at(2)]);

    const busy = reviewServer([at(1), at(2)], at(3));
    const error = await busy.client.datasets.reviews
      .comment('drr_1', 'eur', { text: 'VAT?' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EigenPalConflictError);
    expect(sent(busy.calls)).toHaveLength(2);
  });
});

test.each<[string, (client: EigenPalClient) => Promise<unknown>]>([
  [
    '/dataset-review-requests',
    (c) => c.datasets.reviews.create('invoice-extract', { title: 'Totals', exampleNames: ['eur'] }),
  ],
  ['/webhook/test', (c) => c.webhooks.test('invoice-extract', { body: { id: 1 } })],
  ['/email-servers/ems_1/test', (c) => c.emailServers.test('ems_1', { to: 'ap@example.com' })],
])('a call to %s whose answer was lost is not sent again', async (path, call) => {
  const { client, calls } = clientAnswering(
    () => new Response('{"issues":[]}', { status: 502 }),
    2
  );
  const error = await call(client).catch((e: unknown) => e);
  expect(error).toMatchObject({ status: 502 });
  expect(calls.filter((c) => c.path.endsWith(path))).toHaveLength(1);
});

test('an answer of a gateway is not called an error of the server', async () => {
  const { client } = clientAnswering(() => new Response('<html>', { status: 502 }));
  const error = await client.runs.get('exec_1').catch((e: unknown) => e);
  expect(error).toMatchObject({ status: 502, message: expect.stringContaining('not answering') });
});

test('a review comment whose answer was lost is not sent again', async () => {
  const { client, calls } = clientAnswering(({ method, path }) => {
    if (path === '/v1/dataset-review-requests')
      return { data: [{ id: 'drr_1', automationId: 'auto_1' }], nextCursor: null };
    if (method === 'GET')
      return { id: 'drr_1', items: [{ id: 'item_1', exampleName: 'eur', updatedAt: at(1) }] };
    return new Response('{"issues":[]}', { status: 502 });
  }, 2);
  const error = await client.datasets.reviews
    .comment('drr_1', 'eur', { text: 'VAT?' })
    .catch((e: unknown) => e);
  expect(error).toMatchObject({ status: 502 });
  expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
});

describe('emailServers.set on a stored SMTP server', () => {
  const stored = {
    id: 'ems_1',
    name: 'billing',
    transport: 'smtp',
    host: 'smtp.acme.test',
    port: 2525,
    security: 'tls',
  };
  const base = {
    transport: 'smtp' as const,
    host: 'smtp.acme.test',
    fromEmail: 'ops@acme.test',
    fromName: 'Billing',
  };
  async function update(
    fields: Partial<{ host: string; port: number; security: 'starttls' | 'tls' }>
  ) {
    const { client, calls } = clientAnswering(({ method }) =>
      method === 'GET' ? { data: [stored], nextCursor: null } : stored
    );
    await client.emailServers.set('billing', { ...base, ...fields });
    const { port, security } = calls.at(-1)!.body;
    return { port, security };
  }

  test('keeps the port and security that are left out', async () => {
    expect(await update({})).toEqual({ port: 2525, security: 'tls' });
    expect(await update({ port: 465 })).toEqual({ port: 465, security: 'tls' });
  });

  test('asks for security when the new port rarely goes with the stored one', async () => {
    const error = await update({ port: 587 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EigenPalError);
    expect((error as EigenPalError).message).toContain('security "starttls"');
    expect(await update({ port: 587, security: 'tls' })).toEqual({ port: 587, security: 'tls' });
  });

  test('guesses nothing for another host, or a port under another security', async () => {
    expect(await update({ host: 'smtp.other.test' })).toEqual({
      port: undefined,
      security: undefined,
    });
    expect(await update({ security: 'starttls' })).toEqual({
      port: undefined,
      security: 'starttls',
    });
  });
});
