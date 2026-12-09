/**
 * Run an automation and print its outcome.
 *
 *   EIGENPAL_API_KEY=... EIGENPAL_PROJECT=finance-ops bun examples/quickstart.ts invoice-extract invoice.pdf
 */
import { EigenPalClient } from '@eigenpal/sdk';

const [automation, document] = process.argv.slice(2);
if (!automation || !document) throw new Error('usage: quickstart.ts <automation> <file>');

const client = new EigenPalClient();
const run = await client.run(automation, { document: { path: document } });
console.log(run.state);
console.log('output' in run ? run.output : null);
