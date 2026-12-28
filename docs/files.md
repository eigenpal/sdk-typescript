# Files

A run input can be a value or a file: `{ path }`, a `Blob` or `File`, a Node stream, or `toFile(bytes, 'name.pdf')`. Bytes in memory need the name: the file type is read from it.

```ts
import { readFile } from 'node:fs/promises';
import { EigenPalClient, toFile } from '@eigenpal/sdk';

const client = new EigenPalClient({ project: 'finance-ops' });

const bytes = await readFile('./scan.png');
await client.run('invoice-extract', {
  document: { path: './invoice.pdf' },
  attachment: toFile(bytes, 'scan.png'),
});
```

Small files travel in the run request (multipart). When the files together would pass `multipartMaxBytes` (4.5 MiB by default), the largest are uploaded first and sent as `{ $fileId }`. Self-hosted installations without a body limit can pass `multipartMaxBytes: null`.

## Reusable files

Upload once, pass the id to many runs:

```ts
const file = await client.files.upload({ path: './policy.pdf' });
await client.run('claims-check', { policy: { $fileId: file.id } });
const bytes = await client.files.download(file.id);
await client.files.delete(file.id);
```

`files.upload` picks the transport the server offers (one form, a signed PUT, multipart parts or app-server chunks) and resumes or aborts the session safely. The same protocol is exported as `@eigenpal/sdk/upload`.
