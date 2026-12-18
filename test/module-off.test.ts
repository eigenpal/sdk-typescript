import { describe, expect, test } from 'bun:test';
import { EigenPalClient, EigenPalNotFoundError } from '../src';

// What the app's proxy answers while a module is off for the whole deployment.
const message = 'Anonymizing is not available on this EigenPal deployment.';
const moduleOff = {
  code: 'anonymizer_disabled',
  message,
  issues: [{ field: '<root>', message, code: 'anonymizer_disabled' }],
  error: { code: 'anonymizer_disabled', message },
};

describe('a module switched off', () => {
  test('keeps its code, so it reads differently from a missing batch', async () => {
    const client = new EigenPalClient({
      apiKey: 'eg_test',
      baseUrl: 'http://localhost:3000',
      maxRetries: 0,
      fetch: async () =>
        new Response(JSON.stringify(moduleOff), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const error = await client.anonymizeBatches.get('anb_1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EigenPalNotFoundError);
    expect((error as EigenPalNotFoundError).code).toBe('anonymizer_disabled');
    expect((error as EigenPalNotFoundError).message).toContain(message);
  });
});
