# Evaluation

```ts
import { EigenPalClient } from '@eigenpal/sdk';

const client = new EigenPalClient({ project: 'finance-ops' });

// Run the dataset as an experiment and wait for the scores, as `eigenpal eval`.
const experiment = await client.eval('invoice-extract', { examples: ['eur', 'usd'] });
console.log(experiment.state, experiment.passedCount, experiment.failedCount);

// Earlier experiments of an automation (by id, or by its name).
const automation = await client.automations.get('invoice-extract');
for await (const e of client.experiments.list(automation.id)) console.log(e.id, e.avgScore);
const detail = await client.experiments.get(experiment.id);
```

`eval` evaluates what is live, or a released version (`'invoice-extract@1.4.0'` or `{ version }`). Evaluating local source with a local dataset is the CLI's job: it reads the project folder.

## Dataset reviews

```ts
const review = await client.datasets.reviews.create(automation.id, {
  title: 'Check totals',
  exampleNames: ['eur', 'usd'],
});
await client.datasets.reviews.comment(review.id, 'eur', {
  text: 'Total includes VAT?',
  field: 'total',
});
await client.datasets.reviews.get(review.id, { wait: true }); // until closed
```
