import { describe, expect, test } from 'bun:test';
import { Readable } from 'node:stream';
import { EigenPalClient, toFile } from '../src';

const bytes = new TextEncoder().encode('%PDF-1.4');

function recordingClient() {
  const sent: Request[] = [];
  const client = new EigenPalClient({
    apiKey: 'eg_test',
    baseUrl: 'http://localhost:3000',
    maxRetries: 0,
    fetch: (async (request: Request) => {
      sent.push(request);
      return Response.json({ id: 'exec_1', state: 'succeeded', documents: [] });
    }) as unknown as typeof fetch,
  });
  return { client, sent };
}

const UNNAMED: Array<[string, () => unknown]> = [
  ['a Buffer', () => Buffer.from(bytes)],
  ['an ArrayBuffer', () => bytes.slice().buffer],
  ['a web stream', () => new Blob([bytes]).stream()],
  ['a Node stream without a path', () => Readable.from([bytes])],
  ['a Blob without a type', () => new Blob([bytes])],
  ['a descriptor without a filename', () => ({ content: bytes })],
  ['a descriptor with an empty filename', () => toFile(bytes, '')],
];

describe('a file without a name', () => {
  for (const [what, make] of UNNAMED) {
    test(`${what} is refused before anything is sent`, async () => {
      const { client, sent } = recordingClient();
      await expect(client.run('invoice', { contract: make() })).rejects.toThrow(
        'The file for input "contract" has no name. Pass toFile(bytes, \'invoice.pdf\') instead: the file type is read from the name.'
      );
      await expect(client.anonymize([toFile(bytes, 'a.pdf'), make() as never])).rejects.toThrow(
        'File 2 has no name'
      );
      expect(sent).toHaveLength(0);
    });
  }

  test('files.upload refuses bytes without a name and takes the filename option', async () => {
    const { client, sent } = recordingClient();
    for (const file of [Buffer.from(bytes), bytes.slice().buffer, new Blob([bytes])]) {
      await expect(client.files.upload(file as never)).rejects.toThrow('The file has no name');
    }
    expect(sent).toHaveLength(0);
    await client.files.upload(Buffer.from(bytes) as never, { filename: 'a.pdf' });
    expect(sent.length).toBeGreaterThan(0);
  });

  test('anonymize takes the name beside a Blob, not beside raw bytes', async () => {
    const { client, sent } = recordingClient();
    const raw = { file: Buffer.from(bytes) as never, filename: 'a.pdf' };
    await expect(client.anonymize(raw)).rejects.toThrow('File 1 has no name');
    expect(sent).toHaveLength(0);
    await client.anonymize({ file: new Blob([bytes]), filename: 'a.pdf' });
    expect(((await sent[1]!.formData()).get('file') as File).name).toBe('a.pdf');
  });

  test('a Blob that says its type still starts a run', async () => {
    const { client, sent } = recordingClient();
    await client.run('invoice', { contract: new Blob([bytes], { type: 'application/pdf' }) });
    expect((await sent[0]!.formData()).get('files.contract')).toBeInstanceOf(Blob);
  });
});
