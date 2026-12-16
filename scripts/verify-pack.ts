/**
 * Builds and packs @eigenpal/sdk exactly as npm publishes it, then proves the
 * tarball works for a consumer: plain Node imports both entry points, and a
 * NodeNext TypeScript project typechecks against the shipped declarations.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(import.meta.dir, '..');
const temporary = mkdtempSync(join(tmpdir(), 'eigenpal-sdk-pack-'));
function run(command: string[], cwd = root): string {
  const result = Bun.spawnSync(command, { cwd, stdout: 'pipe', stderr: 'pipe' });
  if (result.exitCode !== 0)
    throw new Error(
      `${command.join(' ')} failed: ${result.stderr.toString()}${result.stdout.toString()}`
    );
  return result.stdout.toString();
}

try {
  run(['bun', 'run', 'build']);
  const packed = JSON.parse(
    run(['npm', 'pack', '--json', '--ignore-scripts', '--pack-destination', temporary])
  ) as unknown;
  // npm 11 answers an array of packs, npm 12 an object keyed by package name.
  const pack = (Array.isArray(packed) ? packed[0] : Object.values(packed as object)[0]) as {
    filename: string;
    files: { path: string }[];
  };
  const paths = (pack.files as { path: string }[]).map((f) => f.path);
  for (const path of paths) {
    const allowed =
      ['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md'].includes(path) ||
      (path.startsWith('dist/') && /\.(js|d\.ts)$/.test(path));
    if (!allowed) throw new Error(`Unexpected package file: ${path}`);
  }
  for (const required of ['dist/index.js', 'dist/index.d.ts', 'dist/upload.js', 'dist/upload.d.ts'])
    if (!paths.includes(required)) throw new Error(`Missing package file: ${required}`);

  const destination = join(temporary, 'node_modules/@eigenpal/sdk');
  mkdirSync(destination, { recursive: true });
  run(['tar', '-xzf', join(temporary, pack.filename), '--strip-components=1', '-C', destination]);
  writeFileSync(join(temporary, 'package.json'), JSON.stringify({ type: 'module' }));

  // Plain Node, no TypeScript loader: the published entry points must load.
  writeFileSync(
    join(temporary, 'consumer.mjs'),
    `import { EigenPalClient, EigenPalError, toFile } from '@eigenpal/sdk';
import * as upload from '@eigenpal/sdk/upload';
const client = new EigenPalClient({ apiKey: 'test', baseUrl: 'http://127.0.0.1:9' });
if (typeof client.run !== 'function' || typeof toFile !== 'function') throw new Error('client surface missing');
if (!(new EigenPalError('x', { status: 400 }) instanceof Error)) throw new Error('error class broken');
if (Object.keys(upload).length === 0) throw new Error('upload entry is empty');
console.log('ok');
`
  );
  const out = run(['node', 'consumer.mjs'], temporary).trim();
  if (out !== 'ok') throw new Error(`Node consumer printed: ${out}`);

  // A strict NodeNext Node consumer (with @types/node, as the file helpers
  // take Node streams) typechecks against the shipped .d.ts files.
  mkdirSync(join(temporary, 'node_modules/@types'), { recursive: true });
  symlinkSync(
    dirname(fileURLToPath(import.meta.resolve('@types/node/package.json'))),
    join(temporary, 'node_modules/@types/node'),
    'dir'
  );
  writeFileSync(
    join(temporary, 'consumer.ts'),
    `import { EigenPalClient, type AutomationTriggers, type EmailDelivery, type Run, type RunEmailTrigger } from '@eigenpal/sdk';
import { DEFAULT_MULTIPART_MAX_BYTES } from '@eigenpal/sdk/upload';
const client = new EigenPalClient({ apiKey: 'test' });
export async function main(): Promise<Run['state']> {
  void DEFAULT_MULTIPART_MAX_BYTES;
  const run = await client.runs.get('run_1');
  return run.state;
}
export async function inspectMail(id: string): Promise<RunEmailTrigger | undefined> {
  const automation = await client.automations.get(id, { project: 'finance' });
  const settings: AutomationTriggers | undefined = automation.settings?.triggers;
  if (!settings?.email?.aliases.length) return;
  for await (const alias of client.automations.email.list(automation.id)) {
    const { data } = await client.automations.email.deliveries(automation.id, alias.id);
    const delivery: EmailDelivery | undefined = data.find((item) => item.status === 'reply_failed');
    if (delivery?.runId) return (await client.runs.get(delivery.runId)).trigger.email;
  }
}
`
  );
  writeFileSync(
    join(temporary, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        target: 'ES2022',
        strict: true,
        noEmit: true,
        lib: ['ES2023', 'DOM'],
        types: ['node'],
      },
      files: ['consumer.ts'],
    })
  );
  run(['bunx', 'tsc', '-p', temporary], root);
  console.log(
    `verify-pack: ${pack.filename} (${paths.length} files) loads in Node and typechecks.`
  );
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
