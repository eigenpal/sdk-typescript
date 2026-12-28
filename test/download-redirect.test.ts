import { afterAll, beforeAll, expect, test } from 'bun:test';
import { EigenPalClient } from '../src';

/** What arrived at the API and at storage, two real servers: `fetch` itself follows redirects. */
let sent: { to: string; headers: Headers }[] = [];
let api: ReturnType<typeof Bun.serve>;
let storage: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  storage = Bun.serve({
    port: 0,
    fetch(request) {
      sent.push({ to: 'storage', headers: request.headers });
      return new Response('bytes', { headers: { 'content-type': 'application/octet-stream' } });
    },
  });
  api = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      sent.push({ to: pathname, headers: request.headers });
      const location = pathname === '/v1/moved' ? `${storage.url}file_1?signature=s` : '/v1/moved';
      return new Response(null, { status: 302, headers: { location } });
    },
  });
});
afterAll(async () => {
  await api.stop(true);
  await storage.stop(true);
});

test('a download redirected to storage does not take the headers of the caller there', async () => {
  sent = [];
  const client = new EigenPalClient({
    apiKey: 'test-key',
    baseUrl: api.url.origin,
    defaultHeaders: { 'X-Gateway-Token': 'of-a-gateway' },
  });
  expect(await (await client.files.download('file_1')).text()).toBe('bytes');
  expect(sent.map((s) => s.to)).toEqual(['/v1/files/file_1/content', '/v1/moved', 'storage']);
  for (const { to, headers } of sent) {
    const expected = to === 'storage' ? [null, null] : ['Bearer test-key', 'of-a-gateway'];
    expect([headers.get('authorization'), headers.get('x-gateway-token')]).toEqual(expected);
  }
});

test('without headers of the caller a redirected download takes no API key to storage', async () => {
  sent = [];
  const client = new EigenPalClient({ apiKey: 'test-key', baseUrl: api.url.origin });
  expect(await (await client.files.download('file_1')).text()).toBe('bytes');
  expect(sent.at(-1)?.to).toBe('storage');
  expect(sent.at(-1)?.headers.get('authorization')).toBeNull();
});

test('a browser does not name the target of a redirect: the download is still answered', async () => {
  const modes: string[] = [];
  const client = new EigenPalClient({
    apiKey: 'test-key',
    baseUrl: 'http://sdk.test',
    defaultHeaders: { 'X-Team': 'finance' },
    fetch: async (input) => {
      const { redirect } = input as Request;
      modes.push(redirect);
      if (redirect === 'follow') return new Response('bytes');
      return Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' });
    },
  });
  expect(await (await client.files.download('file_1')).text()).toBe('bytes');
  expect(modes).toEqual(['manual', 'follow']);
});

test('api() answers a file as a Blob, also from storage, and JSON parsed', async () => {
  sent = [];
  const client = new EigenPalClient({
    apiKey: 'test-key',
    baseUrl: api.url.origin,
    defaultHeaders: { 'X-Gateway-Token': 'of-a-gateway' },
  });
  const moved = await client.api('GET', '/v1/runs/exec_1/artifacts/output/a.xlsx');
  expect(await (moved as Blob).text()).toBe('bytes');
  expect(sent.at(-1)?.headers.get('x-gateway-token')).toBeNull();

  const answer = (body: BodyInit | null, headers: Record<string, string>, method = 'GET') =>
    new EigenPalClient({
      apiKey: 'test-key',
      baseUrl: 'http://sdk.test',
      fetch: async () => new Response(body, { headers }),
    }).api(method, '/v1/x');
  const csv = await answer('a,b', { 'content-type': 'text/csv' });
  expect(await (csv as Blob).text()).toBe('a,b');
  const text = {
    'content-type': 'text/plain',
    'content-disposition': 'attachment; filename="a.txt"',
  };
  expect(await ((await answer('hello', text)) as Blob).text()).toBe('hello');
  expect(await answer('{"a":1}', { 'content-type': 'application/json; charset=utf-8' })).toEqual({
    a: 1,
  });
  expect(await answer('{"a":1}', { 'content-type': 'text/plain' })).toEqual({ a: 1 });
  const plain = await answer('hello', { 'content-type': 'text/plain' });
  expect(await (plain as Blob).text()).toBe('hello');
  await expect(answer('{', { 'content-type': 'application/json' })).rejects.toThrow(SyntaxError);
  expect(await answer(null, {})).toBeNull();
  expect(await answer(null, { 'content-type': 'text/csv' }, 'HEAD')).toBeNull();
});

test('runs.download takes a folder with and without a slash at its end', async () => {
  const client = new EigenPalClient({
    apiKey: 'test-key',
    baseUrl: 'http://sdk.test',
    fetch: async (url) =>
      new Request(url).url.endsWith('/artifacts')
        ? Response.json({ data: [{ path: 'output/a.txt' }, { path: 'input/b.txt' }] })
        : new Response('bytes'),
  });
  for (const paths of [['output'], ['output/']]) {
    const files = await client.runs.download('exec_1', { paths });
    expect(files.map((file) => file.path)).toEqual(['output/a.txt']);
  }
});
