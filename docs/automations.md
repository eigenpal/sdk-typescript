# Automations

Workflows and agents are automations, named by their folder in the project. The project's files live in Git; the SDK reads what is live and drives releases, as the CLI does.

```ts
import { EigenPalClient } from '@eigenpal/sdk';

const client = new EigenPalClient({ project: 'finance-ops' });

const page = await client.automations.list();
const automation = await client.automations.get('invoice-extract');
const status = await client.status(); // what each environment runs
```

## Inspect triggers and deliveries

Use the same calls for an agent or a workflow. `triggers` reports which triggers
are active. `settings.triggers` holds the options declared in code, including
paused aliases and mappings. Settings can be absent before the first live build.
Edit them in `agent.ts` or `workflow.ts` and release the project.

The client adds its configured project to these calls. For an automation of
another project, pass `project` in every call, also when you pass the automation
id: an id is only found in its own project.

```ts
const project = 'finance';
const intake = await client.automations.get('intake', { project });
console.log(intake.triggers.email, intake.settings?.triggers.email?.inputMapping);

for await (const alias of client.automations.email.list(intake.id, { project })) {
  console.log(alias.email, alias.receives);
  const recent = await client.automations.email.deliveries(intake.id, alias.id, { project });
  for (const delivery of recent.data) {
    console.log(delivery.status, delivery.runId);
    if (delivery.runId && delivery.status === 'reply_failed') {
      const run = await client.runs.get(delivery.runId);
      console.log(run.trigger.email?.replyOutcome, run.trigger.email?.replyError);
    }
  }
}
```

Use an organization key belonging to a person or service account for webhook
calls. Editors can read the latest 50 deliveries. Managers can check which
credentials exist with `client.webhooks.get` and send test events.
**A matching test event starts a real run as the caller** and can have side
effects. It skips sender authentication and deduplication. Test the connection
from the sending service to check both.

```ts
const hooks = await client.webhooks.deliveries(intake.id, { project });
const test = await client.webhooks.test(intake.id, {
  project,
  body: { event: 'invoice' },
});
console.log(hooks.data.length, test.outcome, test.runId);
```

## Release, promote, rollback

```ts
// Number what is live (or land a branch first with `branch`), as `eigenpal release`.
const release = await client.release('minor', { notes: 'Higher limit' });

// Open the request that moves a release to the next environment.
const promotion = await client.promote('1.4.0', { environment: 'production' });

// Make the build of an earlier release live again.
await client.rollback('1.3.2');

// Look at, withdraw or restore releases.
for await (const r of client.releases.list()) console.log(r.version);
await client.releases.withdraw('1.4.0');
```

By default, `release` and `promote` poll the operation until it succeeds, fails or
needs someone to merge a request. Inspect `state`, `result` and `error` on the
returned operation. Pass `wait: false` to return immediately. `rollback` returns
when it's done. All three calls take effect without confirmation. Use `dryRun: true`
to see the plan before changing anything.

## Variables and organization settings

```ts
await client.variables.set('OPENAI_KEY', { value: secret, secret: true });
for await (const v of client.variables.list()) console.log(v.name);
await client.emailServers.set('billing', {
  transport: 'smtp',
  host: 'smtp.acme.test',
  fromEmail: 'ops@acme.test',
  fromName: 'Billing',
});
```

`client.emailServers.set` creates the server or updates the one of that name. When you update an SMTP server and leave out `port` and `security`, the stored ones stay. Name both when you change the host or `security`. A new port alone also asks for `security` when the two rarely go together, such as port 465 on a `starttls` server.
