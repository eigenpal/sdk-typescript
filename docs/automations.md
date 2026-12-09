# Automations

Workflows and agents are automations, named by their folder in the project. The project's files live in Git; the SDK reads what is live and drives releases, as the CLI does.

```ts
const page = await client.automations.list();
const automation = await client.automations.get('invoice-extract');
const status = await client.status(); // what each environment runs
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

`release` and `rollback` wait while the server answers 202 (after `Retry-After`); pass `wait: false` to answer at once. `dryRun: true` answers the plan and changes nothing. In a library there is no confirmation: the call is the yes.

## Variables and organization settings

```ts
await client.variables.set('OPENAI_KEY', { value: secret, secret: true });
for await (const v of client.variables.list()) console.log(v.name);
await client.emailServers.set('billing', { transport: 'smtp', host: 'smtp.acme.test' });
```
