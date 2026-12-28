import { expect, test } from 'bun:test';
import { EigenPalClient, EigenPalTimeoutError } from '../src';

const json = { headers: { 'content-type': 'application/json' } };

/** An answer whose headers and first bytes arrive, and then `end` happens. */
const partial = (end: (stream: ReadableStreamDefaultController) => void) =>
  new Response(
    new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"id":'));
        end(stream);
      },
    }),
    json
  );
const brokenOff = () => partial((stream) => stream.error(new TypeError('terminated')));
/** Nothing more comes; the request's own signal ends it, as in `fetch`. */
const stalled = (request: Request) =>
  partial((stream) =>
    request.signal.addEventListener('abort', () => stream.error(request.signal.reason))
  );

function clientAnswering(
  answers: ((request: Request) => Response)[],
  options: { timeoutMs?: number } = {}
) {
  const sent: string[] = [];
  const client = new EigenPalClient({
    apiKey: 'test-key',
    baseUrl: 'http://sdk.test',
    maxRetries: 1,
    ...options,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      sent.push(`${request.method} ${new URL(request.url).pathname}`);
      return answers[Math.min(sent.length, answers.length) - 1]!(request);
    },
  });
  return { client, sent };
}

test('a read whose answer broke off is sent again', async () => {
  const run = clientAnswering([brokenOff, () => Response.json({ id: 'run_1' })]);
  expect(await run.client.runs.get('run_1')).toMatchObject({ id: 'run_1' });
  expect(run.sent).toHaveLength(2);

  const file = clientAnswering([brokenOff, () => new Response('hello')]);
  expect(await (await file.client.files.download('file_1')).text()).toBe('hello');
  expect(file.sent).toHaveLength(2);
});

test('an answer that stalls is a timeout, and a read is sent again', async () => {
  const { client, sent } = clientAnswering([stalled], { timeoutMs: 50 });
  const error = await client.runs.get('run_1').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(EigenPalTimeoutError);
  expect(sent).toHaveLength(2);
});

test('a run whose answer broke off is not started again', async () => {
  const { client, sent } = clientAnswering([brokenOff]);
  const error = await client
    .run('invoice-extract', {}, { wait: false })
    .catch((e: unknown) => e as Error);
  expect((error as Error).message).toBe('terminated');
  expect(sent.filter((call) => call.startsWith('POST'))).toHaveLength(1);
});

test('an abort ends the pause before the next try', async () => {
  for (const answer of [
    () => Response.json({ issues: [] }, { status: 429, headers: { 'retry-after': '30' } }),
    brokenOff,
  ]) {
    const { client, sent } = clientAnswering([answer]);
    const reason = new Error('the user left');
    const controller = new AbortController();
    setTimeout(() => controller.abort(reason), 20);
    const started = Date.now();
    const error = await client.runs
      .get('run_1', { signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).toBe(reason);
    expect(Date.now() - started).toBeLessThan(200);
    expect(sent).toHaveLength(1);
  }
});
