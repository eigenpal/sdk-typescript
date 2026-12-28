import { describe, expect, test } from 'bun:test';
import { Readable } from 'node:stream';
import {
  EigenPalClient,
  EigenPalPayloadTooLargeError,
  EigenPalRateLimitError,
  EigenPalServerError,
  toFile,
} from '../src';
import { isNodeReadableStream } from '../src/lib/fetch-body';
import {
  partIsAuthoritativelyComplete,
  shouldAbortMultipartUploadSession,
  shouldAbortPresignedPutUploadSession,
} from '../src/lib/upload-presigned-multipart';

type StoragePartPutMock = {
  uploaded: Set<number>;
  partPuts: number[];
  partBytes: Map<number, number>;
};

async function consumeFetchPutBody(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ url: string; bytes: number }> {
  const url = String(input instanceof Request ? input.url : input);
  const body = init?.body ?? (input instanceof Request ? input.body : null);
  if (body != null && isNodeReadableStream(body)) {
    let bytes = 0;
    for await (const chunk of body as AsyncIterable<Buffer | Uint8Array | string>) {
      bytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
    }
    return { url, bytes };
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return { url, bytes: body.size };
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    return { url, bytes: body.byteLength };
  }
  const request = input instanceof Request ? input : new Request(input, init);
  return {
    url: request.url,
    bytes: request.body ? (await request.arrayBuffer()).byteLength : 0,
  };
}

function mockStoragePartPut(state: StoragePartPutMock): typeof globalThis.fetch {
  return (async (input, init) => {
    const { url, bytes } = await consumeFetchPutBody(input, init);
    if (!url.startsWith('https://storage.example/part-')) {
      throw new Error(`Unexpected storage request: ${url}`);
    }
    const partNumber = Number(url.slice('https://storage.example/part-'.length));
    state.partPuts.push(partNumber);
    state.uploaded.add(partNumber);
    state.partBytes.set(partNumber, bytes);
    return new Response(null, { status: 200 });
  }) as typeof fetch;
}

async function consumeStoragePut(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { url } = await consumeFetchPutBody(input, init);
  expect(url).toBe('https://storage.example/pending');
  return new Response(null, { status: 200 });
}

/**
 * Tests for multipart file upload — exercises the `-F`-style path the SDK
 * takes whenever `client.run`'s input contains a Node readable stream, a
 * `File` / `Blob`, or a `{ content, filename, mimeType }` descriptor.
 */

interface CapturedRequest {
  url: string;
  method: string;
  contentType: string | null;
  body: string;
}

async function captureRequest(): Promise<{
  fetch: typeof globalThis.fetch;
  captured: CapturedRequest[];
}> {
  const captured: CapturedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    const req = input instanceof Request ? input : new Request(input.toString());
    captured.push({
      url: req.url,
      method: req.method,
      contentType: req.headers.get('content-type'),
      body: req.body ? await req.text() : '',
    });
    if (req.url.endsWith('/v1/files/uploads')) {
      return Response.json({
        transport: 'multipart',
        url: '/v1/files',
        maxFileSizeBytes: 100 * 1024 * 1024,
      });
    }
    return new Response(JSON.stringify({ id: 'exec_abc', kind: 'workflow', state: 'succeeded' }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, captured };
}

describe('multipart file upload', () => {
  test('infers MIME types for macro workbooks and Outlook messages', () => {
    expect(toFile(new Uint8Array(), 'model.xlsm').mimeType).toBe(
      'application/vnd.ms-excel.sheet.macroenabled.12'
    );
    expect(toFile(new Uint8Array(), 'message.msg').mimeType).toBe('application/vnd.ms-outlook');
  });

  test('aborts leftover MPU state only before parts are authoritative', () => {
    expect(shouldAbortMultipartUploadSession({ partsReady: false })).toBe(true);
    expect(shouldAbortMultipartUploadSession({ partsReady: true })).toBe(false);
  });

  test('aborts leftover presigned-PUT state only before storage PUT succeeds', () => {
    expect(shouldAbortPresignedPutUploadSession({ putReady: false })).toBe(true);
    expect(shouldAbortPresignedPutUploadSession({ putReady: true })).toBe(false);
  });

  test('treats a listed part with missing size as incomplete', () => {
    expect(partIsAuthoritativelyComplete([{ partNumber: 1, etag: '"e1"' }], 1, 4)).toBe(false);
    expect(partIsAuthoritativelyComplete([{ partNumber: 1, size: 4, etag: '"e1"' }], 1, 4)).toBe(
      true
    );
  });

  test('client.files.upload sends bytes directly without leaking API auth', async () => {
    const originalFetch = globalThis.fetch;
    let storageAuthorization: string | null = null;
    globalThis.fetch = (async (input, init) => {
      storageAuthorization = new Headers(init?.headers).get('authorization');
      await consumeStoragePut(input, init);
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    try {
      const apiFetch = (async (input) => {
        const request = input instanceof Request ? input : new Request(input.toString());
        if (request.url.endsWith('/v1/files/uploads')) {
          return Response.json({
            transport: 'presigned_put',
            uploadId: 'fup_1',
            fileId: 'file_1',
            url: 'https://storage.example/pending',
            headers: {
              'Content-Type': 'text/plain',
              'Content-Length': '5',
              'x-amz-meta-upload-id': 'fup_1',
            },
            expiresAt: '2026-08-04T10:00:00.000Z',
            maxFileSizeBytes: 100 * 1024 * 1024,
          });
        }
        if (request.url.endsWith('/v1/files/uploads/fup_1/complete')) {
          return Response.json({
            id: 'file_1',
            filename: 'input.txt',
            contentType: 'text/plain',
            size: 5,
            createdAt: '2026-08-04T09:00:00.000Z',
          });
        }
        throw new Error(`Unexpected API request: ${request.url}`);
      }) as typeof fetch;
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        fetch: apiFetch,
        maxRetries: 0,
      });

      const result = await client.files.upload(
        new File(['hello'], 'input.txt', { type: 'text/plain' })
      );

      expect(result.id).toBe('file_1');
      expect(storageAuthorization).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('aborts a presigned session after a thrown storage PUT failure', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError('network failed');
    }) as typeof fetch;
    let abortCalled = false;
    let abortSignal: AbortSignal | undefined;
    try {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async (input) => {
          const request = input instanceof Request ? input : new Request(input.toString());
          if (request.url.endsWith('/v1/files/uploads')) {
            return Response.json({
              transport: 'presigned_put',
              uploadId: 'fup_failed_put',
              fileId: 'file_failed_put',
              url: 'https://storage.example/pending',
              headers: {},
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * 1024 * 1024,
            });
          }
          if (
            request.url.endsWith('/v1/files/uploads/fup_failed_put') &&
            request.method === 'DELETE'
          ) {
            abortCalled = true;
            abortSignal = request.signal;
            return Response.json({ aborted: true });
          }
          throw new Error(`Unexpected API request: ${request.url}`);
        },
      });

      await expect(client.files.upload(new File(['hello'], 'input.txt'))).rejects.toThrow(
        'network failed'
      );
      expect(abortCalled).toBe(true);
      expect(abortSignal?.aborted).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('does not abort after complete fails once storage PUT succeeded', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      await consumeFetchPutBody(input, init);
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    const controller = new AbortController();
    let abortCalled = false;
    try {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async (input) => {
          const request = input instanceof Request ? input : new Request(input.toString());
          if (request.url.endsWith('/v1/files/uploads')) {
            return Response.json({
              transport: 'presigned_put',
              uploadId: 'fup_lost_complete',
              fileId: 'file_lost_complete',
              url: 'https://storage.example/pending',
              headers: {},
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * 1024 * 1024,
            });
          }
          if (request.url.endsWith('/v1/files/uploads/fup_lost_complete/complete')) {
            controller.abort();
            throw new TypeError('complete response lost');
          }
          if (
            request.url.endsWith('/v1/files/uploads/fup_lost_complete') &&
            request.method === 'DELETE'
          ) {
            abortCalled = true;
            return Response.json({ aborted: true });
          }
          throw new Error(`Unexpected API request: ${request.url}`);
        },
      });

      await expect(
        client.files.upload(new File(['hello'], 'input.txt'), { signal: controller.signal })
      ).rejects.toThrow(/stored for fup_lost_complete.*retry complete/);
      expect(controller.signal.aborted).toBe(true);
      expect(abortCalled).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('client.files.upload sends raw multipart form data', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.files.upload(new File(['hello'], 'input.txt', { type: 'text/plain' }));

    expect(captured[0]?.url).toContain('/v1/files/uploads');
    expect(captured[1]?.method).toBe('POST');
    expect(captured[1]?.url).toContain('/v1/files');
    expect(captured[1]?.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(captured[1]?.body).toContain('name="file"');
    expect(captured[1]?.body).toContain('filename="input.txt"');
    expect(captured[1]?.body).not.toContain('[object FormData]');
  });

  test.each([
    ['web stream', () => new Blob(['hello']).stream()],
    ['Node stream', () => Readable.from([Buffer.from('hel'), Buffer.from('lo')])],
    ['Node stream of text', () => Readable.from(['hel', 'lo'])],
  ])('a small file whose `open` answers a %s goes into the form', async (_, open) => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'test-key',
      baseUrl: 'http://localhost:3000',
      fetch,
    });
    const file = { size: 5, filename: 'input.txt', open };

    await client.run('invoice', { document: file }, { wait: false });
    await client.files.upload(file);

    const forms = captured.filter((call) => call.contentType?.startsWith('multipart/form-data'));
    expect(forms).toHaveLength(2);
    for (const form of forms) {
      expect(form.body).toContain('filename="input.txt"');
      expect(form.body).toMatch(/Content-Type: text\/plain[^\r]*\r\n\r\nhello\r\n/);
    }
  });

  test('Blob input switches to multipart/form-data', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'application/pdf' });
    await client.run(
      'invoice',
      { contract_document: blob, language: 'en' },
      { metadata: { requestId: 'req_1' }, tags: ['req_1', 'batch'] }
    );

    expect(captured[0]?.method).toBe('POST');
    expect(captured[0]?.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(captured[0]?.body).toContain('files.contract_document');
    // Non-file scalar travels in the canonical `input` JSON part.
    expect(captured[0]?.body).toContain('name="input"');
    expect(captured[0]?.body).not.toContain('_json');
    expect(captured[0]?.body).toContain('"language":"en"');
    expect(captured[0]?.body).toContain('name="metadata"');
    expect(captured[0]?.body).toContain('name="tags"');
    expect(captured[0]?.body).toContain('["req_1","batch"]');
    expect(captured[0]?.body).toContain('"requestId":"req_1"');
    expect(captured[0]?.body).toContain('name="automation"');
    expect(captured[0]?.body).not.toContain('name="target"');
    expect(captured[0]?.body).toContain('name="wait"');
    expect(captured[0]?.url).toContain('/v1/runs');
    expect(captured[0]?.url).not.toContain('%40');
  });

  test('File input preserves filename', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'invoice.pdf', {
      type: 'application/pdf',
    });
    await client.run('invoice', { invoice: file });

    expect(captured[0]?.contentType).toMatch(/^multipart\/form-data/);
    expect(captured[0]?.body).toContain('filename="invoice.pdf"');
  });

  test('explicit FileDescriptor works with raw bytes', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    const buffer = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    await client.run('invoice', {
      contract: {
        content: buffer,
        filename: 'contract.pdf',
        mimeType: 'application/pdf',
      },
    });

    expect(captured[0]?.contentType).toMatch(/^multipart\/form-data/);
    expect(captured[0]?.body).toContain('filename="contract.pdf"');
    expect(captured[0]?.body).toContain('Content-Type: application/pdf');
  });

  test('no files → JSON body, no multipart switch', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.run('invoice', { language: 'en' });

    expect(captured[0]?.contentType).toBe('application/json');
    expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({
      automation: 'invoice',
      wait: 30,
      input: { language: 'en' },
    });
  });

  test('a run address goes in the body, and `wait: false` asks the server for no hold', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      project: 'default-project',
      fetch,
      maxRetries: 0,
    });

    await client.run('finance/invoice@^1.4', {}, { wait: false });

    expect(new URL(captured[0]!.url).search).toBe('');
    expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({
      project: 'finance',
      automation: 'invoice',
      version: '^1.4',
      input: {},
    });
  });

  test('Node readable stream uploads as multipart with the filename from its path', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    // A `fs.createReadStream`-shaped value: async-iterable readable + `path`.
    const stream = Readable.from([new Uint8Array([0x25, 0x50, 0x44, 0x46])]);
    (stream as unknown as { path: string }).path = '/tmp/uploads/contract.pdf';
    await client.run('invoice', { contract_document: stream });

    expect(captured[0]?.contentType).toMatch(/^multipart\/form-data/);
    // Filename is the basename of the stream's path.
    expect(captured[0]?.body).toContain('filename="contract.pdf"');
    expect(captured[0]?.body).toContain('Content-Type: application/pdf');
  });

  test('toFile attaches a filename + inferred MIME type to raw bytes', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.run('invoice', {
      contract: toFile(new Uint8Array([0x25, 0x50, 0x44, 0x46]), 'contract.pdf'),
    });

    expect(captured[0]?.contentType).toMatch(/^multipart\/form-data/);
    expect(captured[0]?.body).toContain('filename="contract.pdf"');
    // MIME type inferred from the `.pdf` extension.
    expect(captured[0]?.body).toContain('Content-Type: application/pdf');
  });

  test('multiple files all appear in the form data', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    const a = new File([new Uint8Array([1])], 'a.pdf', { type: 'application/pdf' });
    const b = new File([new Uint8Array([2])], 'b.pdf', { type: 'application/pdf' });
    await client.run('invoice', { primary: a, secondary: b });

    expect(captured[0]?.body).toContain('filename="a.pdf"');
    expect(captured[0]?.body).toContain('filename="b.pdf"');
  });

  test('a lost answer: the upload session is asked for again by its key, a small file is not', async () => {
    const keys: string[] = [];
    let files = 0;
    const client = new EigenPalClient({
      apiKey: 'test-key',
      baseUrl: 'http://localhost:3000',
      maxRetries: 2,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.url.endsWith('/v1/files/uploads')) {
          keys.push(((await request.json()) as { idempotencyKey: string }).idempotencyKey);
          return keys.length === 1
            ? new Response('', { status: 502 })
            : Response.json({ transport: 'multipart' });
        }
        files += 1;
        return new Response('{"issues":[]}', { status: 502 });
      },
    });
    const error = await client.files.upload(new File(['a'], 'a.txt')).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 502 });
    expect(keys).toEqual([keys[0]!, keys[0]!]);
    expect(files).toBe(1);
  });

  test('files.upload passes a given idempotencyKey', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.files.upload(new File(['hello'], 'input.txt', { type: 'text/plain' }), {
      idempotencyKey: 'idem_fixed_1',
    });

    expect(captured[0]?.url).toContain('/v1/files/uploads');
    expect(JSON.parse(captured[0]?.body ?? '{}')).toMatchObject({
      filename: 'input.txt',
      size: 5,
      idempotencyKey: 'idem_fixed_1',
    });
  });

  test('files.upload generates an idempotencyKey for session creation', async () => {
    const { fetch, captured } = await captureRequest();
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.files.upload(new File(['hello'], 'input.txt', { type: 'text/plain' }));

    const createBody = JSON.parse(captured[0]?.body ?? '{}') as { idempotencyKey?: string };
    expect(typeof createBody.idempotencyKey).toBe('string');
    expect(createBody.idempotencyKey!.length).toBeGreaterThan(8);
  });

  test('large run file inputs pre-upload via Files and send $fileId JSON', async () => {
    const captured: CapturedRequest[] = [];
    const large = new Uint8Array(5 * 1024 * 1024);
    large.fill(1);
    const fetch: typeof globalThis.fetch = async (input) => {
      const req = input instanceof Request ? input : new Request(input.toString());
      captured.push({
        url: req.url,
        method: req.method,
        contentType: req.headers.get('content-type'),
        body: req.body ? await req.text() : '',
      });
      if (req.url.endsWith('/v1/files/uploads')) {
        return Response.json({
          transport: 'multipart',
          url: '/api/v1/files',
          maxFileSizeBytes: 100 * 1024 * 1024,
        });
      }
      if (req.url.endsWith('/v1/files')) {
        return Response.json({
          id: 'file_large',
          filename: 'big.bin',
          contentType: 'application/octet-stream',
          size: large.byteLength,
          createdAt: '2026-08-04T09:00:00.000Z',
        });
      }
      return new Response(
        JSON.stringify({ id: 'exec_abc', kind: 'workflow', state: 'succeeded' }),
        {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }
      );
    };

    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.run('invoice', {
      document: new File([large], 'big.bin', { type: 'application/octet-stream' }),
      language: 'en',
    });

    expect(captured.some((req) => req.url.includes('/v1/files/uploads'))).toBe(true);
    expect(captured.some((req) => req.url.endsWith('/v1/files'))).toBe(true);
    const createReq = captured.find((req) => req.url.endsWith('/v1/files/uploads'));
    expect(JSON.parse(createReq?.body ?? '{}')).toMatchObject({ purpose: 'run_input' });
    const runReq = captured.find((req) => req.url.includes('/v1/runs'));
    expect(runReq?.contentType).toBe('application/json');
    expect(JSON.parse(runReq?.body ?? '{}')).toEqual({
      automation: 'invoice',
      wait: 30,
      input: {
        document: { $fileId: 'file_large' },
        language: 'en',
      },
    });
  });

  test('multipartMaxBytes null keeps large run files on multipart', async () => {
    const captured: CapturedRequest[] = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      const req = input instanceof Request ? input : new Request(input.toString());
      captured.push({
        url: req.url,
        method: req.method,
        contentType: req.headers.get('content-type'),
        body: req.body ? await req.text() : '',
      });
      return new Response(
        JSON.stringify({
          id: 'exec_multipart',
          kind: 'workflow',
          state: 'succeeded',
        }),
        {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }
      );
    };
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
      multipartMaxBytes: null,
    });

    await client.run('invoice', {
      document: new File([new Uint8Array(5 * 1024 * 1024)], 'big.bin'),
    });

    expect(captured).toHaveLength(1);
    expect(captured[0]?.url).toContain('/v1/runs');
    expect(captured[0]?.contentType).toStartWith('multipart/form-data');
  });

  test('explicit files.upload omits purpose so the file stays reusable', async () => {
    const captured: CapturedRequest[] = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      const req = input instanceof Request ? input : new Request(input.toString());
      captured.push({
        url: req.url,
        method: req.method,
        contentType: req.headers.get('content-type'),
        body: req.body ? await req.text() : '',
      });
      if (req.url.endsWith('/v1/files/uploads')) {
        return Response.json({
          transport: 'multipart',
          url: '/v1/files',
          maxFileSizeBytes: 100 * 1024 * 1024,
        });
      }
      return Response.json({
        id: 'file_keep',
        filename: 'input.txt',
        contentType: 'text/plain',
        size: 5,
        purpose: null,
        createdAt: '2026-08-04T09:00:00.000Z',
      });
    };

    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.files.upload(new File(['hello'], 'input.txt', { type: 'text/plain' }));
    const createBody = JSON.parse(captured[0]?.body ?? '{}') as { purpose?: string };
    expect(createBody.purpose).toBeUndefined();
  });

  test('two mid-size files that exceed the aggregate budget pre-upload enough via Files', async () => {
    const captured: CapturedRequest[] = [];
    let fileSeq = 0;
    const threeMiB = new Uint8Array(3 * 1024 * 1024);
    threeMiB.fill(7);
    const fetch: typeof globalThis.fetch = async (input) => {
      const req = input instanceof Request ? input : new Request(input.toString());
      captured.push({
        url: req.url,
        method: req.method,
        contentType: req.headers.get('content-type'),
        body: req.body ? await req.text() : '',
      });
      if (req.url.endsWith('/v1/files/uploads')) {
        return Response.json({
          transport: 'multipart',
          url: '/v1/files',
          maxFileSizeBytes: 100 * 1024 * 1024,
        });
      }
      if (req.url.endsWith('/v1/files')) {
        fileSeq += 1;
        return Response.json({
          id: `file_${fileSeq}`,
          filename: `part-${fileSeq}.bin`,
          contentType: 'application/octet-stream',
          size: threeMiB.byteLength,
          createdAt: '2026-08-04T09:00:00.000Z',
        });
      }
      return new Response(
        JSON.stringify({ id: 'exec_abc', kind: 'workflow', state: 'succeeded' }),
        {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }
      );
    };

    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      fetch,
      maxRetries: 0,
    });

    await client.run('invoice', {
      primary: new File([threeMiB], 'primary.bin', { type: 'application/octet-stream' }),
      secondary: new File([threeMiB], 'secondary.bin', { type: 'application/octet-stream' }),
      language: 'en',
    });

    // At least one file must leave the run request via Files (aggregate > budget).
    expect(captured.filter((req) => req.url.endsWith('/v1/files')).length).toBeGreaterThanOrEqual(
      1
    );
    const runReq = captured.find((req) => req.url.includes('/v1/runs'));
    expect(runReq).toBeDefined();
    const runBody = runReq!.body;
    // One side is a $fileId JSON reference; the other may remain multipart.
    const hasFileId =
      runBody.includes('"$fileId":"file_1"') || runBody.includes('"$fileId": "file_1"');
    expect(hasFileId).toBe(true);
    if (runReq!.contentType?.startsWith('multipart/form-data')) {
      expect(runBody).toMatch(/filename="(primary|secondary)\.bin"/);
    } else {
      // Both files were pre-uploaded — run is pure JSON with two $fileId refs.
      expect(runReq!.contentType).toBe('application/json');
      const parsed = JSON.parse(runBody) as {
        input: { primary: { $fileId: string }; secondary: { $fileId: string } };
      };
      expect(parsed.input.primary.$fileId).toMatch(/^file_/);
      expect(parsed.input.secondary.$fileId).toMatch(/^file_/);
    }
  });

  test('files.download accepts normal file MIME types as binary', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      maxRetries: 0,
      fetch: async () =>
        new Response(bytes, {
          headers: { 'content-type': 'application/pdf' },
        }),
    });

    const downloaded = await client.files.download('file_pdf');
    expect(downloaded).toBeInstanceOf(Blob);
    expect(downloaded.type).toBe('application/pdf');
    expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(bytes);
  });

  test('files.download still rejects HTML from a misconfigured API host', async () => {
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      maxRetries: 0,
      fetch: async () =>
        new Response('<html>wrong host</html>', {
          headers: { 'content-type': 'text/html' },
        }),
    });

    await expect(client.files.download('file_pdf')).rejects.toThrow(
      'Expected a binary response from the API'
    );
  });

  test('files.download gives an HTML file its bytes', async () => {
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      maxRetries: 0,
      fetch: async () =>
        new Response('<html>a stored page</html>', {
          headers: {
            'content-type': 'text/html',
            'content-disposition': 'attachment; filename="page.html"',
          },
        }),
    });

    expect(await (await client.files.download('file_page')).text()).toBe(
      '<html>a stored page</html>'
    );
  });

  test('an HTML error page of a gateway keeps its error class', async () => {
    for (const [status, expected] of [
      [413, EigenPalPayloadTooLargeError],
      [429, EigenPalRateLimitError],
      [502, EigenPalServerError],
    ] as const) {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async () =>
          new Response('<html>from the gateway</html>', {
            status,
            headers: { 'content-type': 'text/html', 'retry-after': '7' },
          }),
      });
      const error = await client.runs.get('exec_1').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(expected);
      if (error instanceof EigenPalRateLimitError) expect(error.retryAfter).toBe(7);
    }
  });

  test('presigned-multipart slices a Blob and completes without client ETags', async () => {
    const storage = {
      uploaded: new Set<number>(),
      partPuts: [] as number[],
      partBytes: new Map<number, number>(),
    };
    const slices: Array<{ start: number; size: number }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockStoragePartPut(storage);
    try {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async (input, init) => {
          const request = input instanceof Request ? input : new Request(input.toString(), init);
          const url = request.url;
          if (url.endsWith('/v1/files/uploads') && request.method === 'POST') {
            return Response.json({
              transport: 'presigned_multipart',
              uploadId: 'fup_mpu',
              fileId: 'file_mpu',
              partSizeBytes: 5,
              partCount: 3,
              partsUrl: '/v1/files/uploads/fup_mpu/parts',
              completeUrl: '/v1/files/uploads/fup_mpu/complete',
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * 1024 * 1024,
            });
          }
          if (url.endsWith('/v1/files/uploads/fup_mpu/parts') && request.method === 'GET') {
            return Response.json({
              parts: [...storage.uploaded].map((partNumber) => ({
                partNumber,
                size: partNumber === 3 ? 2 : 5,
                etag: `"e${partNumber}"`,
              })),
            });
          }
          if (url.endsWith('/v1/files/uploads/fup_mpu/parts') && request.method === 'POST') {
            const body = JSON.parse(await request.text()) as { partNumber: number };
            return Response.json({
              url: `https://storage.example/part-${body.partNumber}`,
              headers: {},
              partSizeBytes: body.partNumber === 3 ? 2 : 5,
            });
          }
          if (url.endsWith('/v1/files/uploads/fup_mpu/complete')) {
            expect(await request.text()).toBe('{}');
            return Response.json({ id: 'file_mpu', filename: 'doc.bin', size: 12 });
          }
          throw new Error(`Unexpected API request: ${url}`);
        },
      });

      const file = new File([new Uint8Array(12).fill(9)], 'doc.bin');
      const originalSlice = file.slice.bind(file);
      file.slice = ((start?: number, end?: number, type?: string) => {
        slices.push({ start: start ?? 0, size: (end ?? file.size) - (start ?? 0) });
        return originalSlice(start, end, type);
      }) as typeof file.slice;

      const result = await client.files.upload(file);
      expect(result.id).toBe('file_mpu');
      expect(slices.sort((a, b) => a.start - b.start)).toEqual([
        { start: 0, size: 5 },
        { start: 5, size: 5 },
        { start: 10, size: 2 },
      ]);
      expect(storage.partBytes.get(1)).toBe(5);
      expect(storage.partBytes.get(2)).toBe(5);
      expect(storage.partBytes.get(3)).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('path uploads skip already-listed parts and do not drain the file', async () => {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'sdk-mpu-'));
    const filePath = join(dir, 'doc.bin');
    await writeFile(filePath, Buffer.from('abcdefghijkl'));
    const storage = {
      uploaded: new Set<number>([1, 2]),
      partPuts: [] as number[],
      partBytes: new Map<number, number>(),
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockStoragePartPut(storage);
    try {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async (input, init) => {
          const request = input instanceof Request ? input : new Request(input.toString(), init);
          const url = request.url;
          if (url.endsWith('/v1/files/uploads')) {
            return Response.json({
              transport: 'presigned_multipart',
              uploadId: 'fup_path',
              fileId: 'file_path',
              partSizeBytes: 5,
              partCount: 3,
              partsUrl: '/v1/files/uploads/fup_path/parts',
              completeUrl: '/v1/files/uploads/fup_path/complete',
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * 1024 * 1024,
            });
          }
          if (url.endsWith('/parts') && request.method === 'GET') {
            return Response.json({
              parts: [...storage.uploaded].map((partNumber) => ({
                partNumber,
                size: partNumber === 3 ? 2 : 5,
                etag: `"e${partNumber}"`,
              })),
            });
          }
          if (url.endsWith('/parts') && request.method === 'POST') {
            const body = JSON.parse(await request.text()) as { partNumber: number };
            return Response.json({
              url: `https://storage.example/part-${body.partNumber}`,
              headers: { 'content-length': '2' },
              partSizeBytes: 2,
            });
          }
          if (url.endsWith('/complete')) {
            return Response.json({ id: 'file_path', filename: 'doc.bin', size: 12 });
          }
          throw new Error(`Unexpected API request: ${url}`);
        },
      });

      const result = await client.files.upload({ path: filePath, filename: 'doc.bin' });
      expect(result.id).toBe('file_path');
      expect(storage.partPuts).toEqual([3]);
      expect(storage.partBytes.get(3)).toBe(2);
      expect(storage.uploaded).toEqual(new Set([1, 2, 3]));
    } finally {
      globalThis.fetch = originalFetch;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('rejects a one-shot stream that cannot be multipart-resumed', async () => {
    const { Readable } = await import('node:stream');
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      maxRetries: 0,
      fetch: async () => {
        throw new Error('should not negotiate');
      },
    });
    const stream = Readable.from([new Uint8Array([1, 2, 3])]);
    await expect(client.files.upload(stream as never)).rejects.toThrow(/one-shot stream/);
  });

  test('does not abort after complete fails once every part is stored', async () => {
    const storage = {
      uploaded: new Set<number>(),
      partPuts: [] as number[],
      partBytes: new Map<number, number>(),
    };
    let abortCalled = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockStoragePartPut(storage);
    try {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async (input, init) => {
          const request = input instanceof Request ? input : new Request(input.toString(), init);
          const url = request.url;
          if (url.endsWith('/v1/files/uploads') && request.method === 'POST') {
            return Response.json({
              transport: 'presigned_multipart',
              uploadId: 'fup_complete_fail',
              fileId: 'file_complete_fail',
              partSizeBytes: 4,
              partCount: 1,
              partsUrl: '/v1/files/uploads/fup_complete_fail/parts',
              completeUrl: '/v1/files/uploads/fup_complete_fail/complete',
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * 1024 * 1024,
            });
          }
          if (url.endsWith('/parts') && request.method === 'GET') {
            return Response.json({
              parts: [...storage.uploaded].map((partNumber) => ({
                partNumber,
                size: 4,
                etag: `"e${partNumber}"`,
              })),
            });
          }
          if (url.endsWith('/parts') && request.method === 'POST') {
            return Response.json({
              url: 'https://storage.example/part-1',
              headers: {},
              partSizeBytes: 4,
            });
          }
          if (url.endsWith('/complete')) {
            return Response.json(
              {
                issues: [{ field: 'uploadId', message: 'Upload cannot complete: promoting' }],
                requestId: 'req_complete_fail',
              },
              { status: 409 }
            );
          }
          if (url.endsWith('/v1/files/uploads/fup_complete_fail') && request.method === 'DELETE') {
            abortCalled = true;
            return Response.json({ aborted: true });
          }
          throw new Error(`Unexpected API request: ${url}`);
        },
      });

      await expect(client.files.upload(new File(['note'], 'note.txt'))).rejects.toThrow(
        /remain stored for fup_complete_fail.*retry complete/
      );
      expect(abortCalled).toBe(false);
      expect(storage.uploaded.has(1)).toBe(true);
      expect(storage.partBytes.get(1)).toBe(4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('aborts a multipart session after an unrecoverable part failure', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      await consumeFetchPutBody(input, init);
      return new Response(null, { status: 403 });
    }) as typeof fetch;
    let abortCalled = false;
    try {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async (input, init) => {
          const request = input instanceof Request ? input : new Request(input.toString(), init);
          const url = request.url;
          if (url.endsWith('/v1/files/uploads') && request.method === 'POST') {
            return Response.json({
              transport: 'presigned_multipart',
              uploadId: 'fup_part_fail',
              fileId: 'file_part_fail',
              partSizeBytes: 4,
              partCount: 1,
              partsUrl: '/v1/files/uploads/fup_part_fail/parts',
              completeUrl: '/v1/files/uploads/fup_part_fail/complete',
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * 1024 * 1024,
            });
          }
          if (url.endsWith('/parts') && request.method === 'GET') {
            return Response.json({ parts: [] });
          }
          if (url.endsWith('/parts') && request.method === 'POST') {
            return Response.json({
              url: 'https://storage.example/forbidden',
              headers: {},
              partSizeBytes: 4,
            });
          }
          if (url.endsWith('/v1/files/uploads/fup_part_fail') && request.method === 'DELETE') {
            abortCalled = true;
            return Response.json({ aborted: true });
          }
          throw new Error(`Unexpected API request: ${url}`);
        },
      });

      await expect(client.files.upload(new File(['note'], 'note.txt'))).rejects.toThrow(
        /Storage part upload failed \(403\)/
      );
      expect(abortCalled).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('re-uploads a listed part when ListParts omits size', async () => {
    const storage = {
      uploaded: new Set<number>(),
      partPuts: [] as number[],
      partBytes: new Map<number, number>(),
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockStoragePartPut(storage);
    try {
      const client = new EigenPalClient({
        apiKey: 'eg_test',
        baseUrl: 'http://localhost:3000',
        maxRetries: 0,
        fetch: async (input, init) => {
          const request = input instanceof Request ? input : new Request(input.toString(), init);
          const url = request.url;
          if (url.endsWith('/v1/files/uploads')) {
            return Response.json({
              transport: 'presigned_multipart',
              uploadId: 'fup_nosize',
              fileId: 'file_nosize',
              partSizeBytes: 4,
              partCount: 1,
              partsUrl: '/v1/files/uploads/fup_nosize/parts',
              completeUrl: '/v1/files/uploads/fup_nosize/complete',
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * 1024 * 1024,
            });
          }
          if (url.endsWith('/parts') && request.method === 'GET') {
            return Response.json({
              parts: storage.uploaded.has(1)
                ? [{ partNumber: 1, size: 4, etag: '"e1"' }]
                : [{ partNumber: 1, etag: '"e1"' }],
            });
          }
          if (url.endsWith('/parts') && request.method === 'POST') {
            return Response.json({
              url: 'https://storage.example/part-1',
              headers: {},
              partSizeBytes: 4,
            });
          }
          if (url.endsWith('/complete')) {
            return Response.json({ id: 'file_nosize', filename: 'note.txt', size: 4 });
          }
          throw new Error(`Unexpected API request: ${url}`);
        },
      });

      const result = await client.files.upload(new File(['note'], 'note.txt'));
      expect(result.id).toBe('file_nosize');
      expect(storage.partPuts).toEqual([1]);
      expect(storage.partBytes.get(1)).toBe(4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('http-chunked PUTs sequential slices then completes', async () => {
    const chunkPuts: number[] = [];
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      maxRetries: 0,
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input.toString(), init);
        const url = request.url;
        if (url.endsWith('/v1/files/uploads') && request.method === 'POST') {
          return Response.json({
            transport: 'http_chunked',
            uploadId: 'fup_chunk',
            fileId: 'file_chunk',
            chunkSizeBytes: 5,
            chunkCount: 3,
            chunksUrl: '/v1/files/uploads/fup_chunk/chunks',
            completeUrl: '/v1/files/uploads/fup_chunk/complete',
            expiresAt: '2026-08-04T10:00:00.000Z',
            maxFileSizeBytes: 100 * 1024 * 1024,
          });
        }
        const chunkMatch = url.match(/\/chunks\/(\d+)$/);
        if (chunkMatch && request.method === 'PUT') {
          chunkPuts.push(Number(chunkMatch[1]));
          return Response.json({
            accepted: true,
            chunkIndex: Number(chunkMatch[1]),
            size: 5,
          });
        }
        if (url.endsWith('/v1/files/uploads/fup_chunk/complete')) {
          return Response.json({ id: 'file_chunk', filename: 'notes.txt', size: 12 });
        }
        throw new Error(`Unexpected API request: ${url}`);
      },
    });

    const result = await client.files.upload(new File(['abcdefghijkl'], 'notes.txt'));
    expect(result.id).toBe('file_chunk');
    expect(chunkPuts).toEqual([0, 1, 2]);
  });
});

describe('anonymizer documents over the request limit of EigenPal Cloud', () => {
  const MB = 1024 * 1024;

  /** Adds one document; answers the form fields each documents request had, and the other calls. */
  async function add(
    transport: 'http_chunked' | 'multipart' | 'presigned_put',
    respond: (form: FormData) => Response,
    size = 8 * MB,
    { filename = 'Žiadosť.pdf', type = 'application/pdf' } = {}
  ) {
    const forms: Record<string, unknown>[] = [];
    const calls: string[] = [];
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      maxRetries: 0,
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input.toString(), init);
        const path = new URL(request.url).pathname;
        if (path.endsWith('/batches/anb_1/documents')) {
          const form = await request.formData();
          const file = form.get('file');
          forms.push({ ...Object.fromEntries(form), ...(file && { file: (file as File).size }) });
          return respond(form);
        }
        if (path === '/v1/files/uploads') {
          const asked = (await request.json()) as { filename: string; contentType: string };
          calls.push(`create ${asked.filename} ${asked.contentType}`);
          if (transport === 'presigned_put')
            return Response.json({
              transport,
              uploadId: 'fup_1',
              fileId: 'file_1',
              method: 'PUT',
              url: 'https://storage.example/pending',
              headers: { 'content-type': asked.contentType },
              completeUrl: '/v1/files/uploads/fup_1/complete',
              expiresAt: '2026-08-04T10:00:00.000Z',
              maxFileSizeBytes: 100 * MB,
            });
          return Response.json(
            transport === 'multipart'
              ? { transport, url: '/v1/files', maxFileSizeBytes: 100 * MB }
              : {
                  transport,
                  uploadId: 'fup_1',
                  fileId: 'file_1',
                  chunkSizeBytes: 4 * MB,
                  chunkCount: 2,
                  chunksUrl: '/v1/files/uploads/fup_1/chunks',
                  completeUrl: '/v1/files/uploads/fup_1/complete',
                  expiresAt: '2026-08-04T10:00:00.000Z',
                  maxFileSizeBytes: 100 * MB,
                }
          );
        }
        calls.push(`${request.method} ${path.replace('/v1/files/uploads/', '')}`);
        const chunk = path.match(/\/chunks\/(\d+)$/);
        return Response.json(
          chunk ? { accepted: true, chunkIndex: Number(chunk[1]), size: 4 * MB } : {}
        );
      },
    });
    const file = new Blob([new Uint8Array(size)], { type });
    const result = await client.anonymizeBatches
      .add('anb_1', [{ file, filename, relativePath: 'a/b' }])
      .catch((error: Error) => error);
    return { result, forms, calls };
  }
  const added = () => Response.json({ id: 'and_1' }, { status: 201 });
  const refuse = (status: number, message: string) =>
    Response.json({ code: 'refused', message }, { status });

  test('go to storage first and are added by their upload, which stays uncompleted', async () => {
    const { result, forms, calls } = await add('http_chunked', added);
    expect(result).toEqual([{ id: 'and_1' }] as never);
    expect(forms).toEqual([{ relativePath: 'a/b', uploadId: 'fup_1', filename: 'Žiadosť.pdf' }]);
    expect(calls).toEqual([
      'create document.pdf application/pdf',
      'PUT fup_1/chunks/0',
      'PUT fup_1/chunks/1',
    ]);
  });

  test('go to storage over a signed URL, as on EigenPal Cloud', async () => {
    const originalFetch = globalThis.fetch;
    const puts: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const { url, bytes } = await consumeFetchPutBody(input, init);
      puts.push(`${url} ${bytes}`);
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    try {
      const { result, forms, calls } = await add('presigned_put', added);
      expect(result).toEqual([{ id: 'and_1' }] as never);
      expect(puts).toEqual([`https://storage.example/pending ${8 * MB}`]);
      expect(forms).toEqual([{ relativePath: 'a/b', uploadId: 'fup_1', filename: 'Žiadosť.pdf' }]);
      expect(calls).toEqual(['create document.pdf application/pdf']);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('upload any text file as a type that the upload route takes', async () => {
    for (const [filename, type, asked] of [
      ['calendar.ics', 'text/calendar', 'create document.txt text/plain'],
      ['server.log', 'application/octet-stream', 'create document.txt text/plain'],
      ['export', 'application/x-ndjson', 'create document.txt text/plain'],
      ['page.html', 'text/html', 'create document.html text/html'],
      ['.pdf', 'application/octet-stream', 'create document.pdf application/octet-stream'],
      ['Zmluva.Novak', 'application/pdf', 'create document application/pdf'],
    ] as const) {
      const { forms, calls } = await add('http_chunked', added, 8 * MB, { filename, type });
      expect(calls[0]).toBe(asked);
      expect(forms[0]!.filename).toBe(filename);
    }
  });

  test('go in the request when the server takes them, and so do small ones and those over 25 MB', async () => {
    const large = await add('multipart', added);
    expect(large.forms).toEqual([{ filename: 'Žiadosť.pdf', relativePath: 'a/b', file: 8 * MB }]);
    for (const size of [1 * MB, 26 * MB]) {
      const { forms, calls } = await add('http_chunked', added, size);
      expect(forms).toEqual([{ filename: 'Žiadosť.pdf', relativePath: 'a/b', file: size }]);
      expect(calls).toEqual([]);
    }
  });

  test('go in the request to a server that does not know uploadId, without leaving the upload', async () => {
    const { result, forms, calls } = await add('http_chunked', (form) =>
      form.get('file') ? added() : refuse(400, 'Missing file')
    );
    expect(result).toEqual([{ id: 'and_1' }] as never);
    expect(forms.at(-1)).toEqual({ filename: 'Žiadosť.pdf', relativePath: 'a/b', file: 8 * MB });
    expect(calls.at(-1)).toBe('DELETE fup_1');
  });

  test('a refused document deletes the upload and is not sent again', async () => {
    const { result, forms, calls } = await add('http_chunked', () =>
      refuse(400, 'The batch is full.')
    );
    expect((result as Error).message).toContain('The batch is full.');
    expect(forms).toHaveLength(1);
    expect(calls.at(-1)).toBe('DELETE fup_1');
  });
});

describe('request timeout', () => {
  test('a caller abort signal does not switch the request timeout off', async () => {
    // A server that never answers until the request is aborted.
    const hang = ((input: Request) =>
      new Promise((_, reject) =>
        input.signal.addEventListener('abort', () => reject(input.signal.reason))
      )) as unknown as typeof globalThis.fetch;
    const client = new EigenPalClient({
      apiKey: 'test',
      baseUrl: 'https://api.example',
      timeoutMs: 50,
      maxRetries: 0,
      fetch: hang,
    });
    const caller = new AbortController();
    const started = Date.now();
    await expect(
      client.api('GET', '/v1/projects', { signal: caller.signal })
    ).rejects.toMatchObject({ name: 'EigenPalTimeoutError' });
    expect(Date.now() - started).toBeLessThan(2000);
    // The caller's own abort still aborts, and is not reported as a timeout.
    const mine = new AbortController();
    const pending = client.api('GET', '/v1/projects', { signal: mine.signal });
    mine.abort(new Error('stop'));
    await expect(pending).rejects.toThrow('stop');
  });
});

test('a path with no file says so', async () => {
  const client = new EigenPalClient({ apiKey: 'test', baseUrl: 'https://api.example' });
  await expect(client.files.upload({ path: './no-such.pdf' })).rejects.toThrow(
    'File not found: ./no-such.pdf'
  );
  await expect(client.files.upload({ path: import.meta.dir })).rejects.toThrow('is not a file');
});
