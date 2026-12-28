# Errors

Every API error is an `EigenPalError` with `status`, `code` (the server's stable word: `not_live`, `approval_required`, `not_found`, ...), `message`, `hint` (what to do next), `requestId` and the whole `envelope`.

| Class                          | Status                                                             |
| ------------------------------ | ------------------------------------------------------------------ |
| `EigenPalValidationError`      | 400 (`issues[]`)                                                   |
| `EigenPalAuthError`            | 401                                                                |
| `EigenPalForbiddenError`       | 403                                                                |
| `EigenPalNotFoundError`        | 404                                                                |
| `EigenPalConflictError`        | 409                                                                |
| `EigenPalPayloadTooLargeError` | 413                                                                |
| `EigenPalRateLimitError`       | 429 (`retryAfter` seconds)                                         |
| `EigenPalServerError`          | 5xx                                                                |
| `EigenPalError`                | any other, such as 402 (no credits) or 415 (file type)             |
| `EigenPalTimeoutError`         | a request or a wait ran out (`record`: the last record a wait saw) |

```ts
import { EigenPalClient, EigenPalError, EigenPalTimeoutError } from '@eigenpal/sdk';

const client = new EigenPalClient({ project: 'finance-ops' });

try {
  await client.release('patch');
} catch (err) {
  if (err instanceof EigenPalError && err.code === 'approval_required') console.log(err.hint);
  else if (err instanceof EigenPalTimeoutError) console.log('still going', err.record);
  else throw err;
}
```

A run that failed is not an error: it answers with `state: 'failed'` and `error`.
