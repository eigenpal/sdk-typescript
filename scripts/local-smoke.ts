#!/usr/bin/env bun
/**
 * End-to-end smoke of `@eigenpal/sdk` against a live EigenPal: the read
 * methods of every resource, error mapping, the bad-baseUrl guard, and one
 * run when `EIGENPAL_SMOKE_AUTOMATION` names one.
 *
 *   EIGENPAL_BASE_URL=http://localhost:3000 EIGENPAL_API_KEY=... [EIGENPAL_PROJECT=...] \
 *   [EIGENPAL_SMOKE_AUTOMATION=invoice-extract] bun run scripts/local-smoke.ts
 */
import {
  EigenPalAuthError,
  EigenPalClient,
  EigenPalError,
  EigenPalNotFoundError,
} from '@eigenpal/sdk';

const results: Array<{ name: string; ok: boolean }> = [];
async function check(name: string, fn: () => Promise<string>): Promise<void> {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`ok   ${name}: ${detail}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const client = new EigenPalClient();

await check('models.list', async () => `${(await client.models.list()).items.length} models`);
await check(
  'automations.list',
  async () => `${(await client.automations.list()).items.length} automations`
);
await check('runs.list', async () => {
  const page = await client.runs.list({ limit: 5 });
  return `${page.items.length} runs, next ${page.nextCursor ?? 'none'}`;
});
await check(
  'reviews.list',
  async () => `${(await client.reviews.list({ limit: 5 })).items.length} tasks`
);
await check(
  'emailServers.list',
  async () => `${(await client.emailServers.list()).items.length} servers`
);
await check('projects.list', async () => `${(await client.projects.list()).items.length} projects`);
if (process.env.EIGENPAL_PROJECT) {
  await check('status', async () => `${(await client.status()).environments.length} environments`);
  await check(
    'releases.list',
    async () => `${(await client.releases.list()).items.length} releases`
  );
}
await check('runs.get of a missing run is EigenPalNotFoundError', async () => {
  try {
    await client.runs.get('run_does_not_exist');
  } catch (err) {
    if (err instanceof EigenPalNotFoundError) return `code ${err.code ?? '-'}`;
    throw err;
  }
  throw new Error('no error');
});
await check('a bad key is EigenPalAuthError', async () => {
  try {
    await new EigenPalClient({ apiKey: 'eg_invalid' }).models.list();
  } catch (err) {
    if (err instanceof EigenPalAuthError) return 'refused';
    throw err;
  }
  throw new Error('no error');
});
await check('a non-API base URL is refused clearly', async () => {
  try {
    await new EigenPalClient({ baseUrl: 'https://eigenpal.com' }).models.list();
  } catch (err) {
    if (err instanceof EigenPalError) return err.message.slice(0, 60);
    throw err;
  }
  throw new Error('no error');
});
const automation = process.env.EIGENPAL_SMOKE_AUTOMATION;
if (automation) {
  await check(`run ${automation}`, async () => {
    const run = await client.run(automation, {}, { timeoutMs: 5 * 60_000 });
    return `${run.id} ${'state' in run ? run.state : ''}`;
  });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
