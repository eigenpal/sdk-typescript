# @eigenpal/sdk

## 1.3.9

### Patch Changes

- 83ea591: The TypeScript and Python SDKs know the trigger `cron`: in `triggers` and `settings.triggers` of an automation, as the trigger type of a run, and as a filter when you list runs.
- 9064092: `reviews.list` takes `production`: only the reviews of production runs, without those of drafts, branch previews and experiments.

## 1.3.3

### Patch Changes

- 1692a88: The answer of the API key check now includes the key's deploy rights: what it may make live under the organization's release rules.
- f3a02b6: The builds in a project's status now include `warnings`: what a succeeded build warned about.
- e4d8c2f: The answer of `runs.cancel` has `cancellation.stoppedRuns`: how many runs the request stopped, the run itself and the runs it started.
- 74b4b79: The types of a run's usage say whether `input` includes the input read from and written to the cache.
- aa501b8: `eigenpal release` on GitHub says when it waits for a required check of the pull request (`waiting: pipeline`), and names a required check that did not pass.
- 4de0a99: `eigenpal release` on GitLab says when it waits for the pipeline of the merge request (`waiting: pipeline`), and what the merge request lacks when GitLab does not merge it, such as a failed pipeline or open threads, instead of asking for an approval that would not help.
- 53aad3c: `eigenpal webhooks get` shows in `ownerProblem` why every request to a webhook is refused when the person its runs act as left the organization or lost runner access.
- 2021718: The bundled guides say to enforce GitLab merge trains, so that a release does not merge past them, and name the case where the EigenPal check and its evals hold a release: "Pipelines must succeed" on GitLab, or a required check on GitHub.
- 3500d13: The examples in `eigenpal run --help` and `eigenpal docs read --help` work as they are printed. The first left out two required inputs and the second named a page that does not exist.

  `eigenpal check` no longer says that an old `tmpl_...` template id stops working in 1.3.0. It still runs, and a later release will remove it.

  The SDK reference says what `promote` and `rollback` wait for. `promote` waits by default until the request into the next environment is open. The version is live there only after a person merges the request. `rollback` has no `wait` option: the earlier build is live when it answers.

- 519409f: The Python SDK accepts an API key with a newline at its end, as read from a file; it failed with an error that printed the key. Both SDKs say that the server is not answering for a 502, 503 or 504 of a gateway, not "internal server error". A file input given as a path or text says how to send the file.
- e385259: `DatasetExample` has the optional `revision` of the example.
- 14ddb12: `eigenpal release` that stops because a build failed after the merge names `eigenpal status` and what the server says to do. It named `eigenpal check` before, which finds nothing when the failed build is a newer commit of somebody else.
- 8a1d201: When the server leaves workflows out of a release plan because you cannot open them, `eigenpal release --dry-run` reads the full list from your clone. The release answer has the field `automationsHidden`.
- ef875b1: `eigenpal release --ref <commit> --dry-run` shows the tracked branch, and no longer shows `queues  -` when the build has none. `eigenpal rollback <version>` of a release that is live already shows its commit and build. The command that `eigenpal variables set` suggests when it refuses a value keeps your `--project`, `--scope` and other settings, so it sets the same variable.
- 0a6d3fe: When the server does not answer `eigenpal release`, the command now finds your release by the commit you released. A push to the branch right after it no longer makes the command stop with `already_exists`, and a release that somebody else made in the meantime is not reported as yours, also when it holds your commit.
- 89bfe02: `client.reviews.list` with an automation's name and a project also lists the reviews of your own draft runs.
- 9a9e457: The usage of a run has `childRunsHidden` (Python: `child_runs_hidden`) when it also started workflows or agents you cannot open.
- 72aeb24: `runs.download` takes a folder in `paths` also with a slash at its end, such as `output/`. Its reference now says which files it gives without `paths`.
- 41d5110: The type of a run has `outputUnavailable`: `true` when a succeeded run has an output that cannot be read at the moment.
- 72aeb24: `client.api` now answers a file as a file: a `Blob` in TypeScript, `bytes` in Python, for example for one output file of a run or a ZIP of them. Before, it tried to read the file as JSON and failed. In TypeScript, an upload or a run with a path where there is no file now says "File not found" and not that the path is not a file.
- e79c9dc: The SDK docs show how to read the triggers and deliveries of an automation in another project: pass `project` in every call, also with an automation id. The Python sample that tests an email server now runs as written.
- 71f1456: The SDK guides now show how to save the output files of a run, handle a failed run, find a run by its tag and read runs page by page.
- c4622c9: The SDK docs show how to change and approve a human review with code that runs: fields are named by JSON pointer (`/total`) and each change passes the version of the task.
- 16a06de: A download that the server redirects to file storage no longer takes your own headers there. In the TypeScript and Python SDKs these are `defaultHeaders` (`default_headers`), and in Python also cookies and what your `event_hooks` add. They may hold a token, for example of a gateway. Your API key was never sent to storage. In a browser the redirect is followed by the browser, which decides what it sends.
- 3ee3d27: Fixes in the TypeScript and Python SDKs:
  - Following the logs of a run (`runs.logs` with `follow`) gives each event once. Before, it repeated the whole history on every read.
  - `datasets.reviews.comment` works again. Before, it always answered `400`.
  - `emailServers.set` (`email_servers.set` in Python) can update an SMTP server without naming `port` and `security`: the stored ones stay. Before, only the first call worked. If you change the host or `security`, name both.
  - Filters that take several values, such as `state` and `tag` in `runs.list` and `expand` in `runs.get`, also accept a single value in their types: `runs.list({ state: 'failed' })`.

- 9a2f628: TypeScript and Python SDKs:
  - HTML files download. Before, `files.download`, `runs.download` and the other downloads refused a file whose type is HTML and said that the base URL was wrong.
  - An error page from a proxy or load balancer in front of EigenPal keeps the error class of its status: 413, 429 and 5xx. Before, it was a plain `EigenPalError` about the base URL.

- 8bb4927: The migration guide of the TypeScript SDK says that `client.automations.move()` is removed, because the name of an automation is its folder in Git. Before, it named an API call that does not exist.
- 29886e2: When the answer to a call is lost, the TypeScript and Python SDKs no longer send these calls a second time: `datasets.reviews.create`, `webhooks.test`, `emailServers.test` (`email_servers.test` in Python) and `files.upload` of a small file. Before, one call could make two reviews, runs, emails or files. You get the error and can check before you try again.
- 2fb061b: Python SDK: uploads of large files now use the proxy, certificates and transport you set in `httpx_args`. Before, their bytes ignored these settings, so uploads could fail on networks where only the proxy may reach the internet. If you set your own proxy, certificates or transport, they must be able to reach the storage host too. An upload to storage still never carries your API key or default headers, and your event hooks do not run for it.
- 2005b1e: The samples of the TypeScript and Python guides name every import they need. The sample that corrects a review passes the amount as a number and no longer fails when no review is waiting.
- b6b0e48: `run` in the TypeScript and Python SDKs keeps to short timeouts:
  - With a request timeout of 30 seconds or less on the client, a longer run no longer ends in a timeout error without the id of the run that was started. `run` waits for its outcome as documented.
  - `run` with a wait timeout under 30 seconds stops waiting when that time is over. Before, it could take 30 seconds longer. Other waits also end on time now, up to 5 seconds earlier than before. The error has the run in `.record`.

- c1f89ad: `emailServers.set` (`email_servers.set` in Python) asks for `security` when you change only the port of an SMTP server to one that rarely goes with the stored `security`, such as port 465 on a `starttls` server. Name `security` to use an unusual pair.
- fdcbd93: TypeScript SDK: a read whose answer breaks off or stalls halfway is sent again like any other lost answer, and an answer that stalls ends with `EigenPalTimeoutError`. Before, you got a plain `TypeError` or `DOMException` at once. Aborting your `signal` now also ends the pause before a retry, for example a long `Retry-After`.
- bcc8e71: TypeScript SDK: a file given as `{ size, filename, open }` may answer `open` with a web or Node stream for small files too. Before, only large files could, and a small one failed with "Stream factory returned a non-Blob body".
- 0b266c7: In both SDKs a file without a name (bytes, `BytesIO`, a stream without a path) is refused before anything is sent, with a message that says how to give it one. Before, it ended in "not JSON serializable", ".file" as an unsupported type, or a failed run. Agents, which take files of any type, got it as `file`: they now need a name too. `anonymize` no longer uploads a wrong document for raw bytes with a `filename` beside them.
- c4f60e3: In the TypeScript and Python SDKs, `runs.get` with both `expand` and `wait` gives the expanded parts of a run that was still going when you asked. Before, `steps`, `input` and `usage` were missing unless the run had already ended.
- 9275a8f: `eigenpal status` no longer reports `build_failed` with the advice to run `eigenpal check` when no build failed: a problem of the production branch itself, such as a repository EigenPal cannot read, is `not_live` and its message says what to do.
- f624e55: `eigenpal webhooks rotate` with `--dry-run`, or before it asks for a yes, now says when the server would refuse the change, for example a secret URL for a webhook that takes only a bearer secret. Before, it showed a plan that could not be applied. The SDKs have the same check as `dryRun`.

## 1.3.1

### Minor Changes

- 0eaf391: `fail` takes an optional `reason` (capital letters, digits and underscores, at most 64 characters) and `details` (a JSON object of at most 4 KB). `eigenpal runs get` and `runs list` show the reason, `expected.json` accepts it in `$error`, and the TypeScript and Python SDKs have `error.reason` and `error.details` on a run. The error guide also suggests how to report findings that do not stop a run.

## 1.3.0

### Patch Changes

- 17dd748: `eigenpal anonymize`, `eigenpal anonymize-batches add` and the SDKs add documents up to 25 MB on EigenPal Cloud. Before, files over 4.5 MB were refused there.
- c6263fd: The help and the bundled docs match what the commands do: `eigenpal init` says which servers host projects on EigenPal Git, setting a secret from a file is shown as `eigenpal variables set NAME @file --secret`, and the SDK guide says to name the project of the workflow or agent you run. The SDK error for a missing or invalid API key names the right place in Studio: Developer → API Keys.
- 934dbe9: Errors a new project meets early say what helps. When a build fails on EigenPal's side, `eigenpal run`, `eval` and `status` say so, give the reason, and suggest trying again instead of fixing your source. `eigenpal release` does the same for the build of a merged branch, and builds it again. `eigenpal check <name>` suggests an eval only when there are examples, and otherwise how to add one from a run. `eigenpal automations get` explains how to add an evaluator to an agent, and a refused connection to your own computer first asks whether EigenPal is running there.

  The project status names the cause of a failed build: `failureCause` is `project`, `eigenpal` or `other`.

- 3eacf68: `eigenpal datasets add --from-run` now writes the corrections approved in Verification. It wrote the uncorrected output before, without saying so. It warns about corrections that are missing from the example, also when they were made in a review step you cannot open. When two corrections of a run differ, nothing is written until you name the right one with the new `--verification` flag. When you cannot read an approved verification, nothing is written either.

## 1.2.1

### Minor Changes

- 3ba890d: The TypeScript and Python SDKs can anonymize documents: `client.anonymize(files)` creates a batch to review in Studio, and `client.anonymizeBatches` (`client.anonymize_batches` in Python) lists, reads, waits for, extends, downloads, reruns, renames and deletes batches. Available where the `anonymizer` module is on; otherwise they answer 404 `anonymizer_disabled`.

## 1.2.0

### Minor Changes

- e6afb61: The TypeScript and Python clients can submit tasks to Verification, wait for a decision and download the original or reviewed lineage. They also expose parser and extractor runs, evidence downloads and confidence calibration for experiments. Binary evidence is returned as a Blob in TypeScript and bytes in Python.

### Patch Changes

- 01e7fb4: The EigenPal CLI and SDK READMEs now show the latest published versions and link directly to each package's documentation and license.

## 1.1.0

### Minor Changes

- e08a628: **Breaking:** the TypeScript and Python clients follow the API: a dataset example is named by its name everywhere (`eval.example`, `example` parameters) and `exampleId` is gone, a run's `version` is a release number or null, automations have no `title` and list items have `project` in place of `projectId`, and a name that several projects hold fails with `ambiguous_project` instead of `ambiguous_automation`. Both clients expose typed trigger settings for agents and workflows. For an email run, `client.runs.get` returns the sender, subject and reply outcome in `trigger.email`. Use `client.automations.email.list` for full addresses, `client.automations.email.deliveries` and `client.webhooks.deliveries` for history, and `client.webhooks.test` to send a test event that can start a real run. Automation detail and webhook calls now use the client project when resolving a name.

## 1.0.4

### Patch Changes

- 11eec2a: Project status types: a problem's `source` can be `live`, for a workflow or agent the live build holds that did not go live.

## 1.0.3

### Patch Changes

- 1ffe49e: Run timing types include `waitingForWorker`.
- 8afeccf: `client.webhooks` (`get`, `rotate`, `revoke`, `signingSecret.set|clear`, `verifyToken.set|clear`) manages the credentials of a workflow's webhook trigger.

## 1.0.0

### Major Changes

- 4c45867: The `eigenpal templates` command is removed, and with it `client.templates` in the TypeScript and Python SDKs. A Word or Excel file a workflow fills is a File template, a folder in the project (`resources/templates/<slug>/`). The `/v1/templates` API keeps working until 1.3.0 through `eigenpal api` or `client.api`.

  `eigenpal setup` keeps the formatting of `package.json` when it adds scripts. `eigenpal dev` in a clone that is not linked to a project says to run `eigenpal link` instead of printing the server's error. Opening a File template in Word no longer makes `eigenpal dev` upload new drafts: Office lock files, `.DS_Store` and similar files are ignored.

- 4c45867: Releases and promotions run on the server: `POST /v1/projects/{id}/releases` and `/promote` answer 202 with an operation the server carries out on its own, and `GET /v1/projects/{id}/operations/{operationId}` follows it. `eigenpal release`, `eigenpal promote`, `client.release()` and `client.promote()` ask once and poll the operation; leaving early (`--no-wait`, a timeout) no longer stops the work, and asking again follows the same operation.
- 4c45867: **Breaking: the SDKs mirror the CLI 1.0.** `@eigenpal/sdk` and the Python `eigenpal` package are now generated from one source, the API and the CLI command table, so each method has the name of the command it mirrors and calls the same route: `eigenpal runs get <run>` is `client.runs.get(run)`, `eigenpal datasets reviews create` is `client.datasets.reviews.create()`, `eigenpal release` is `client.release()`.
  - `client.run()` waits for the outcome by default, as `eigenpal run` does; `{ wait: false }` (Python `wait=False`) answers once queued. `waitForCompletion`, `wait_for_completion` and `run_and_wait()` are gone. A wait that runs out throws `EigenpalTimeoutError` with the last record in `.record`.
  - The project comes from the client (`project`, or `EIGENPAL_PROJECT`): `client.status()`, `client.release()`, `client.promote()`, `client.rollback()`, `client.releases.*`.
  - CLI names: `humanReviews` is `reviews`, `automations.experiments` is `experiments`, `datasetReviewRequests` is `datasets.reviews`, `projects.releases` is `releases`.
  - Lists answer a page (`items`, `nextCursor`) that iterates every item.
  - Errors carry the server's `code` and `hint`.
  - Removed: `@eigenpal/sdk/generated`, `getRawClient()`, `@hey-api/client-fetch` (no dependencies now), Python's `eigenpal._generated.models` and the `attrs` and `python-dateutil` dependencies, and the methods of routes that are Studio surfaces or Git files in 1.0. `client.api(method, path)` reaches any route.

  Each SDK has a migration page with the old and new call for every 0.x method.

### Minor Changes

- 4c45867: `GET /v1/auth/check` names a project key's project as `{ id, slug }`, like every other response. Run events page with `cursor` and `nextCursor` (null on the last page), the convention human reviews use: `runs.events(runId, { cursor })` in TypeScript and `runs.events(run_id, cursor=...)` in Python read a run with more than 1000 events to the end. Python `run(..., project=...)` names the project a target is looked up in, like TypeScript `run(target, input, { project })`.
- 4c45867: `eigenpal variables set` takes `--drafts` (and `--no-drafts`) to let drafts and branch or pull request previews read a secret, and reports `availableToDrafts`. Without a value (`eigenpal variables set NAME --drafts --scope organization`) it changes only that setting and keeps the stored value; `PUT /v1/variables/{name}` likewise takes no `value` on a replace; the SDK's variables methods take and return `availableToDrafts`. Without it a secret reaches only released runs, and a draft that reads one fails with `env_var_live_only`.
- 4c45867: The environments answer gains `installation` (each environment of the installation in order, with the Git credential name and user it uses) and `configured` (what the project's configuration says per environment), and `setup.environments` lists every environment not set up yet; `POST /v1/projects/{id}/environments/setup` sets them all up in one commit. Setup requests now come from `eigenpal/_setup/<project>`. `eigenpal status` names every environment a project is not set up in yet.
- 4c45867: Workflow builds install packages through the organization's package registry settings: a default registry such as an Artifactory or Nexus mirror, registries for npm scopes, a CA bundle and a proxy. The CLI reads them when it is signed in, says where packages come from, keeps using the last settings it read when the server is unreachable, and takes credentials from your own `.npmrc` as before. Set `EIGENPAL_PACKAGE_REGISTRY=off` to install with only your own npm configuration. The SDKs gain `GET /api/v1/package-registry`.
- 4c45867: A project says where it lives in each environment in its project configuration (`environments: { <name>: { repo, branch, path } }`), written as plain values (EigenPal reads the file without running it). `eigenpal check` refuses a value it cannot read and, when signed in, environment names the server does not have or that skip one. `eigenpal status` shows each environment's repository, branch and path and where they come from (`environmentsFrom`). `eigenpal promote` refuses a project that runs only in the first environment with `environments_not_set_up` (exit 6), naming the setting to add, and its plan shows where the project lands (`into`). The status and environments answers gain `mapping`, `setup` and `problems`, and `POST /v1/projects/{id}/environments/setup` writes the setting for a project's first promotion.
- 4c45867: `eigenpal promote --create-branch` creates the target environment's branch (named in the project's configuration) from the target repository's default branch when it does not exist yet. Without the flag the command stops with `target_branch_missing` (exit 6) and names it; `--dry-run` shows whether the branch exists (`targetBranch`). A Git host that refuses to create it answers `branch_create_refused` (exit 6) with what to ask your Git admin. `POST /v1/projects/{id}/promote` and `POST /v1/projects/{id}/environments/setup` take `createBranch`, and the setup takes `dryRun`. On an installation that promotes between environments, the first environment imports a repository as a project with its own Git token (no Git connection and no promotion route needed).
- 4c45867: Promoting a project carries the latest release of the environment only. `ref` no longer chooses what is promoted: it names the release you expect (its tag, its number or its commit), and anything else is refused with `not_latest_release`. A project without a release on the environment's branch answers `not_released`. Promotion sources are now `tag` (the latest release) or `next_hop`.
- 4c45867: `eigenpal reviews list --status <pending|approved|rejected|cancelled|all>` lists decided review tasks, newest first, with who decided each one and when (`reviewer`, `decidedAt`); review tasks also name their input files (`subject`). `eigenpal reviews get` shows the reviewer and decision time and explains each field's `reason` in words (`reasonText`). `eigenpal runs get` keeps the review on a finished run: `review` now carries its `status`, `step`, `reviewer`, `decidedAt` and `reason`. In the SDKs, `humanReviews.list` takes a `status`, and review tasks carry `subject`, `completedAt` and `completedByName`; a run's detail lists its decided reviews (`execution.humanReviews`).
- 4c45867: A run's `timing` says how long people held it at a review (`reviewWaitMs`, and `reviewWaitSince` while one is open), so review time no longer reads as running time. `runs.list` takes `parent`: `none` for top-level runs only, or run ids for the runs those runs started.
- 4c45867: Workflow experiments take optional `tags`, stored on every run of the experiment, and listing experiments filters by `tag`. Tags starting with `eigenpal:` are reserved for deploys from CI.
- 4c45867: Add `client.projects`: `releases.list`, `releases.create`, `releases.get`, `releases.withdraw` and `releases.restore` for project releases (`v1.4.0`, or `<folder>/v1.4.0`), `rollback(project, { to, keepRelease })` and `environments(project)`. A project release is the version of every workflow and agent of the project. Release create and rollback are never retried on a lost response. The Python SDK has the same methods (`keep_release`, `dry_run`).
- 4c45867: The project status type describes each automation's `evals` as its latest eval result on the live version (`{ latest }`, or null without evals) instead of a boolean.
- 4c45867: Breaking: `automations.createVersion` and `automations.restoreVersion` (`POST /v1/automations/{id}/versions` and `POST /v1/automations/{id}/versions/{versionId}/restore`) are refused for every workflow, since every workflow is in a project and Git is the source of truth for its definition. They answer 403 with issue code `definition_in_git` and a message naming the project, so a client can tell this refusal from a missing permission (`forbidden`). Change the workflow in its repository, push, and run `eigenpal release`; to go back to an earlier build, activate its version with `automations.promoteVersion` (or `eigenpal rollback`). The Python SDK's `create_version` and `restore_version` behave the same way.

### Patch Changes

- 4c45867: Vitest eval suites fail every pending case with a clear message when the eval runner cannot start or sends malformed output, and stopping Vitest (bail, timeout or Ctrl+C) cancels the running experiment. `concurrency` must be a positive integer. Agent evaluator configs now include the agent's `outputSchema` at the same pinned source commit.
- 4c45867: The package READMEs and AUTHORING.md describe 1.0: every code sample in AUTHORING.md passes `eigenpal check` and the type check, a code step's output schema goes through `createStep`, `.invoke` uses `mode: 'child'`, the README shows the 1.0 run request and answer, and the CLI README no longer lists a `types` command. The dataset reference uses `review` and `fail` step ids, and the docs say that every agent receives the contents of its file inputs.
- 4c45867: Release automation types include `added`, set for a workflow or agent that was not in the release before.
- 4c45867: Studio's run form can fill its inputs from a dataset example, names the field in every problem, and no longer sends untouched text as `""` (a blank nullable field runs as `null`, a blank optional one is left out). Booleans are a Yes/No toggle, and a rerun with changes brings the earlier run's uploaded files. Approving a review summarizes the values you changed, and the review queue names a case by its first short input values. The releases table shows each release's eval results per workflow and agent, linked to the experiment (`automationId` on a release's eval rows). A project's status says which automation started an agent's last run (`lastRunBy`). The CLI note for an agent draft says it was uploaded to EigenPal, not to your Git host.
- 4c45867: `eigenpal eval <name>@<branch>` and `eigenpal run <name>@<branch>` right after a push wait for the branch's newest commit to be previewed instead of using the older preview. A preview that does not finish building within `--timeout` exits 3 and starts nothing.

  Experiments of a preview name its branch or pull request and commit (`preview` in `eigenpal eval`, `experiments get` and the API).

  `eigenpal releases get` lists the release evals of agents next to those of workflows (`kind`), and the release hint suggests `eigenpal eval` for every workflow the release changes before its agents.

  `eigenpal eval` of an automation with no examples asks only for an example when it already has an evaluator. `eigenpal check` says that an expected.json may leave out a field no exactDiff `select` reads. `eigenpal automations get <name>@live` counts the examples of the clone it runs in, and shows the variables an agent reads. A draft run names every local agent it runs, also those an imported sub-workflow calls.

  The `scores` argument of a callback pass rule (`.defineEvalPass((scores) => ...)`) is documented: it maps each evaluator's name to its score from 0 to 1.

- 4c45867: Vitest runs each repository eval suite as one experiment, so Studio shows one row per suite. Cases still report live and run five at a time by default (set `concurrency` to change it). A case finishes only when its evaluators have graded it. Failures name the evaluators that failed and link the run, and timeouts cancel the remaining work. Experiment runs now include an `outcome` field (`pending`, `passed`, `failed`, `errored` or `ungraded`).
- 4c45867: `eigenpal experiments list` reports an experiment whose runs all errored as `failed` and counts errored runs as failed examples; `experiments get` says that a failed run got no evaluator. `llmJudge` takes `judgedOnly: ['field']` for free-text fields only the judge grades, so expected.json may leave them out and `eigenpal check` does not warn about them, and judge selectors and custom scores receive the example's `input`. Experiments report `erroredCount`.
- 4c45867: A pull request merged before its EigenPal check finished stops the check's evals, since the release scores the same content. Those stopped experiments are left out of `eigenpal experiments list` and of an example's runs; `eigenpal experiments list --all` (and `runs list --example <name> --all`) lists them. The API takes `includeMerged=true` on `GET /v1/automations/{id}/experiments` and, with `hasExample` or `exampleId`, on `GET /v1/runs`.
- 4c45867: `projects create` on a protected main merges its pull request with a merge commit where the repository allows one, and brings your branch in line with main afterwards, so the first `eigenpal release` no longer conflicts with the scaffold. `projects create --dry-run` lists what the commit that goes live holds and names uncommitted or untracked work it leaves out. `release --dry-run` warns when main does not merge cleanly into your branch, says plainly that the release goes live before any eval scores it (and how to see scores first), calls a squash commit a squash commit, and marks new automations as new. `releases get` shows the eval scores recorded when the release went live. `status` right after `projects create` says the first build is on its way.

  A release that lands a commit changing only datasets now builds it instead of waiting forever. While it waits, `release` names the commit it waits for, and the server stops after 45 minutes with a `not_live` error that names the commit that was not built.

- 4c45867: Release types include the `verify` plan step and the `verifying` operation step of a branch release.
- 4c45867: The migration guide says where File templates live now: a .docx or .xlsx file anywhere in the project, imported by the workflow that fills it.
- 4c45867: Workflow steps run once by default again, as in 0.25: a workflow's `retry` applies only to steps that are safe to replay (`web.read`, `email.send`, `http.request` with GET or HEAD), a step's own `retry` is honoured, and attempts wait with backoff. A workflow invoked inline by name brings its variables, its files and its output defaults. A `forEach` with concurrency stops starting items after one fails. An unpinned workflow of another project run inline is a type error. `eigenpal check` accepts imports written with `.js`. `eigenpal clone` keeps your own AGENTS.md and CLAUDE.md. `auth logout --profile` removes the named profile. `link --replace` repairs a broken link. Evals sign in like `eigenpal run`. Piped output keeps its warnings. Starters without a dataset get no `eval` script. `auth login` uses the same default server as every other command. Ctrl+C in `eigenpal dev` exits 130. The TypeScript client keeps its request timeout when you pass an abort signal.
- 4c45867: A run whose workflow reads variables that are not set is refused when it is started (409 `variable_missing`), naming the variables and the command that sets them, instead of failing after it waited for a worker. A failed run says why it failed rather than "Run failed while running.". A run waiting on an agent or workflow it started says so in `waitingFor` (with that run and whether it is queued or running), also in `eigenpal experiments get`; run steps carry `waitingOn` and no longer show the wait reason as an error. `eigenpal runs get` adds `commit`, the project commit that ran. `eigenpal check --connected` and `eigenpal automations get` check variables with a project key too.
- 4c45867: Add `client.automations.builds(id)` to page through a workflow's builds with each version's commit and compiler, and type the build a run started on as `source.build` on run detail responses.
- 4c45867: `ExperimentRef` (the experiment lookup by id) includes `automation`, the automation's name, or null when it is unknown.
- 4c45867: `client.projects.create()` (TypeScript) and `client.projects.create()` (Python) create a project from a GitHub or GitLab repository, with the same options as `eigenpal projects create`: `repo`, `dir` and `branch`. The Git connection is found when none is named.
- 4c45867: `WorkflowRelease` has an optional `refusal`: on a promote or rollback dry run, the organization's deploy rule that would refuse it, with a message naming who can change it.
- 4c45867: The `definitionSnapshot` of a workflow run is documented as leaving out compiled code and TypeScript source, which appear as `bundleRefs` and `source.filesRef`.
- 4c45867: `RunSource` has `project` (the run's project, null for the default project) and `commitSha` (the source commit of a workflow version built from a repository).

## 0.25.4

### Patch Changes

- 7a90341: Run targets accept workflow version ranges such as `workflows.extract-invoice@^1`, and run sources include `requestedVersion`.

## 0.23.7

### Patch Changes

- 9469d09: Stop retrying run start and rerun after a lost response, keep the server message for 409, 413 and 422 errors (new `EigenpalConflictError` and `EigenpalPayloadTooLargeError`), encode dataset review request ids in URLs, and expose the upload helpers at `@eigenpal/sdk/upload`.

## 0.23.1

### Patch Changes

- 4690f8e: `folders.list` types `tree` as `'true' | 'false'` to match the API, which now rejects any other value.

## 0.20.99

### Minor Changes

- 996d1ef: Run responses expose structured errors with a machine-readable code, message,
  retryability, and the configured business status code and step for workflow
  rejections. Update consumers of the previous string error to read error.message.
  HTTP success remains independent of the processing outcome.

## 0.20.91

### Patch Changes

- cdfc91d: Refresh CLI and SDK dependencies for continued compatibility and maintenance.

## 0.20.86

### Patch Changes

- ab37b58: Regenerated the SDK models from the API specification. Nullable fields are now described as a list of types instead of a choice of single types, with no change in accepted values. The email server update model documents that `transport` is left out of a name or enabled-only update.

## 0.20.69

### Patch Changes

- a5395aa: The Python SDK now requires an updated certificate trust store that excludes compromised certificate authorities, improving HTTPS connection security.

## 0.20.45

### Minor Changes

- 0be0b92: The TypeScript and Python SDKs now follow the chunked Files upload transport for large on-prem uploads when storage-direct transfer is disabled.

## 0.20.42

### Patch Changes

- 4da7de5: The `tags` option when starting a run now documents that tags are returned in every webhook event as `data.run.tags`, for correlating events with your own records.

## 0.20.41

### Patch Changes

- c76c348: Listing runs accepts a `hasExample` filter (`has_example` in Python) that returns only runs linked to a dataset example.

## 0.20.28

### Minor Changes

- 6f7d5e5: Review document-parser migrations before publishing them with the new parser migration command. Updated workflow templates and agent guidance use automatic parsing by default. Inspect parsing configuration readiness through the CLI and SDKs to check whether your deployment has providers for scanned documents.

## 0.20.27

### Patch Changes

- 3267908: Strengthened Python SDK generation security while preserving Python 3.10 compatibility.
- 736a6c8: TypeScript SDK file uploads and automation operations now return precise response types, improving autocomplete and compile-time checks.

## 0.20.21

### Minor Changes

- 7e2ebe0: Pass execution tags when starting workflow or agent runs with the TypeScript and Python SDKs, including runs with file inputs. Filter run history by tag using the runs client.

## 0.20.9

### Patch Changes

- 9a30b02: Reviews → Datasets: dataset review requests gain a `cancelled` lifecycle status. The CLI accepts `update --status cancelled` (and shows it in `list --status` filters), and the TypeScript/Python SDK status enums include the new value.

## 0.20.6

### Patch Changes

- 0119440: Reviews → Datasets: the TypeScript and Python SDKs expose the tenant-wide dataset review inbox as `client.datasetReviewRequests.list()` / `client.dataset_review_requests.list()`, with the same status filter and pagination as the Studio queue.

## 0.20.5

### Patch Changes

- faf6d1e: Dataset review SDK types and helpers now expose `removed` instead of `rejected` for item status, progress, field/file decisions, and update actions.

## 0.20.3

### Minor Changes

- baddbf0: Expected-output files are covered too: items carry `currentExpectedFiles` (null means pristine snapshot) and `fileDecisions`; `getItemFile` / `get_item_file` accept `kind: 'expected'` to download reviewer-corrected bytes (default stays `input`); `recordItemFileDecision` / `record_item_file_decision` records per-file approve/reject or notes (`decision: null` clears); `editItemFile` / `edit_item_file` uploads corrected bytes for an existing path or a brand-new upload (50MB cap).

## 0.20.0

### Minor Changes

- 0ce2092: `client.automations.datasetReviewRequests` (`dataset_review_requests` in Python) covers the full dataset review lifecycle: list and get with `progress`, `focusFields`, `ignoredFields`, `fieldDecisions`, and `inputDrifted`; create with reviewer instructions and per-field notes; update request metadata or close with status; update items including `field-decision` (pass `decision: null` to clear); and the per-user activity trail. Dataset write-back stays manual — there is no lock endpoint.

## 0.17.5

### Patch Changes

- 1769389: Python SDK: installs now require `anyio` 4.14.2 or newer. Earlier versions encoded host names with IDNA 2003 when opening a TLS connection, so a crafted host name could be matched against the wrong certificate. The TypeScript SDK is unaffected.

## 0.16.12

### Minor Changes

- ff1b8c9: The TypeScript and Python SDKs now include `GET /api/v1/runs/{id}/steps/{stepExecutionId}` so you can load one step’s full input and output after listing slim run steps.

## 0.16.9

### Minor Changes

- cd71a31: The TypeScript and Python SDKs now expose automation move and delete methods plus first-class folder management. Integrations can organize workflows, filter automation lists by folder, manage the complete folder lifecycle, and withdraw human-review field confirmations without dropping down to raw HTTP requests.

## 0.16.7

### Patch Changes

- 35375db: TypeScript SDK file helpers now infer the correct media types for `.xlsm` workbooks and `.msg` Outlook messages.

## 0.16.4

### Minor Changes

- 1c48a4a: The TypeScript and Python SDKs now upload large files through resumable multipart sessions, streaming from a path or seekable source so callers do not have to load the whole object into memory.

## 0.16.2

### Minor Changes

- d46a558: TypeScript and Python SDKs now expose human-review resources for listing and retrieving tasks, confirming corrected fields, downloading attached source files, and approving or rejecting paused runs.

## 0.16.0

### Minor Changes

- 4464686: TypeScript and Python SDKs now manage organization email servers: list, create, inspect, update, delete, and send a connectivity test. Stored credentials are never returned.

## 0.13.1

### Patch Changes

- 56f8c5f: The TypeScript and Python SDKs now include `client.models.list()` so you can discover configured text, vision, and OCR models for the current environment from the public API catalog.
- 57ccf0b: The TypeScript SDK now handles generated request parameters without exposing prototype-chain properties.
- 56f8c5f: TypeScript and Python clients now expose `client.templates` for uploading, listing, inspecting, downloading, replacing, and deleting document templates. Uploads negotiate direct storage transfer when needed, existing reusable file IDs can be used without another upload, and downloads can target immutable revision IDs.

## 0.13.0

### Minor Changes

- 4f84288: TypeScript and Python SDKs can list dataset examples with `include: "metadata"`. That returns ids, names, annotations, and expected file refs without loading each example's input and expected JSON. The default remains a full payload, so existing list calls stay unchanged.
- aaf5a04: The TypeScript and Python SDKs can create, promote, and restore workflow versions. Create a tagged candidate with `activate: false`, evaluate it without moving the live version, then call `promoteVersion` / `promote_version` when it is ready. Existing restore helpers still roll a workflow back to an earlier snapshot.

  Name-conflict errors expose `conflictingWorkflowId` on the typed error envelope.

## 0.11.3

### Minor Changes

- c1e52c7: Generated run types now distinguish a completed run from the async accepted envelope (`RunAccepted`), and include `parentExecutionId` for child invoke-workflow runs.

## 0.11.0

### Minor Changes

- ac3c115: The TypeScript and Python SDKs now transparently upload large run inputs without crossing cloud request limits, follow secure storage-direct downloads, and default cloud calls to `api.eigenpal.com`. Set `multipartMaxBytes` / `multipart_max_bytes`, or `EIGENPAL_MULTIPART_MAX_BYTES`, to match a self-hosted proxy; use `null` / `None` to keep every run file on multipart. Explicit `files.upload` files remain reusable until deleted.

### Patch Changes

- 6b3e08f: TypeScript file uploads now follow the server-negotiated multipart endpoint, improving compatibility across hosted and self-managed route layouts.

## 0.10.15

### Patch Changes

- 064ec4f: SDK clients now expose the trace-inclusive experiment export option for deeper debugging and audit review.

## 0.10.8

### Patch Changes

- 548b976: The Python SDK now requires Python 3.10 or newer. Python 3.9 has reached the end of its support window, and dropping it keeps the SDK on current, actively maintained dependencies. If you are still on Python 3.9, upgrade to 3.10+ to continue receiving SDK updates.

## 0.10.5

### Minor Changes

- d3a8b79: Run start types now model file inputs explicitly. SDK users can pass reusable file handles with `$fileId` or inline file bytes with `$inline`, matching the public API behavior for file-backed workflow runs.

## 0.10.3

### Patch Changes

- e48cb81: Remove `fileVerdict` from run review correction types; file correction intent is encoded via `correctedArtifactPath`.

## 0.9.0

### Minor Changes

- c35d5d4: Clean up the public runs and evaluation API surface: move workflow eval operations onto automations, expose run scores/artifacts through the unified runs API, and update CLI/SDK helpers to use the canonical routes.

  Breaking: `runs.evalResults` and `GET /api/v1/runs/{id}/eval-results` are replaced by `runs.scores` and `GET /api/v1/runs/{id}/scores`.

- 1a7b2ab: Expose canonical automation dataset example file routes in the generated SDK.

## 0.8.0

### Minor Changes

- d620a00: Expose the clean public automation API around automations, runs, files/artifacts, datasets, evaluators, experiments, evaluation results, and run promotion. This intentionally breaks the pre-v1 SDK/CLI surface that exposed workflow- and agent-specific top-level resources outside the explicit legacy compatibility routes.

  > [!WARNING]
  > **Breaking change (pre-v1).** The workflow- and agent-specific top-level
  > resources have been removed in favor of a single automation-centric surface.
  > These packages are still 0.x, so this breaking redesign ships as a `minor`
  > bump. Update your integration before upgrading.

  #### Removed
  - Top-level workflow resources, e.g. `client.workflows.*`, including
    `client.workflows.executions.runAndWait(...)` and the rest of the
    `client.workflows.executions.*` tree.
  - Top-level agent resources, e.g. `client.agents.*` (runs, reviews, traces,
    files, expected artifacts).
  - Top-level source/git resources, e.g. `client.sources.*`.

  #### New equivalents
  - **Start a run:** use `client.run('workflows.<slug>', input, options)` (and
    `client.run('agents.<slug>', ...)`). In the TypeScript SDK, `run-and-wait`
    is `client.run(target, input, { waitForCompletion })`; in the Python SDK use
    `client.run_and_wait(target, input=...)`.
  - **Browse automations** (workflows + agents): `client.automations.list()`,
    `client.automations.get(id)`, `client.automations.versions(id)`,
    `client.automations.triggers(id)`, plus
    `client.automations.dataset|examples|evaluators|experiments.*`.
  - **Inspect & control runs:** `client.runs.list()`, `client.runs.get(id)`,
    `client.runs.cancel(id)`, `client.runs.rerun(id)`, `client.runs.promote(id)`,
    `client.runs.usage(id)`, `client.runs.steps(id)`, `client.runs.events(id)`,
    and `client.runs.artifacts|eval_results|reviews|trace.*`.
  - **Manage reusable files:** `client.files.upload(...)`, `client.files.get(id)`,
    `client.files.download(id)`, `client.files.delete(id)`.

  #### Migration
  - `client.workflows.executions.runAndWait('<slug>', input)` →
    `client.run('workflows.<slug>', input, { waitForCompletion })` (TS) /
    `client.run_and_wait('workflows.<slug>', input=...)` (Python).
  - `client.workflows.executions.create('<slug>', input)` →
    `client.run('workflows.<slug>', input)`.
  - `client.agents.runs.create('<slug>', input)` →
    `client.run('agents.<slug>', input)`.
  - `client.workflows.get('<slug>')` / `client.agents.get('<slug>')` →
    `client.automations.get('workflows.<slug>')` /
    `client.automations.get('agents.<slug>')`.
  - Listing/inspecting executions previously under
    `client.workflows.executions.*` / `client.agents.runs.*` →
    `client.runs.*` (e.g. `client.runs.list()`, `client.runs.get(id)`).
  - `eigenpal runs promote` now accepts only `--name` (optional). Use
    `eigenpal runs reviews update` to set corrected JSON before promoting.
    Review and corrected-file commands work for both workflow and agent runs.

  #### DX fixes
  - `client.runs.*` read methods are now typed against the generated OpenAPI
    models; use `isRunFinished()` to narrow `run()` / `rerun()` responses before
    accessing `output`.
  - `eigenpal agents dataset push --file` accepts a `.zip` archive (matching
    `pull` output) as well as a directory.

## 0.7.2

### Minor Changes

- c5a709c: Public workflow list/detail responses include `apiEnabled` and `triggers`; run definition docs note workflow-only scope.

## 0.7.1

### Patch Changes

- 9db3f01: Expose `apiEnabled` and `triggers` on `AgentSummary` for runtime trigger projection.

## 0.7.0

### Minor Changes

- 963fd6c: Unify run detail on `GET /api/v1/runs/{id}`: return the canonical Run object directly (no `{ run: ... }` envelope) and merge expanded fields in-place via documented `expand` tokens. Remove the session-only `expand=internal` dashboard escape hatch; SDKs and CLI now use explicit expand lists.

### Patch Changes

- 12c00d8: Docs: clearer wording in the file-input and TypeScript-runtime sections. No API or behavior changes.

## 0.6.17

### Patch Changes

- 716c3cf: Update the hosted default API base URL and API-key guidance from `app.eigenpal.com` to `studio.eigenpal.com`.

## 0.6.15

### Minor Changes

- ca87265: Unify workflow and agent run starts behind the canonical `/api/v1/run/{target}` endpoint, root `eigenpal run` / `eigenpal rerun` commands, and root SDK `client.run()` / `client.rerun()` methods.

  The old nested CLI commands and SDK resource methods for starting workflow or agent runs have been removed.

## 0.6.10

### Patch Changes

- 99ca1b4: Unify agent and workflow run commands and SDK helpers on the shared `/api/v1/runs` API, including the public `client.runs` facade and regenerated SDK reference docs.

## 0.6.9

### Minor Changes

- 5e7c051: Add `observability` (phase timeline + structured failure) to workflow execution and agent run status API responses.

## 0.6.4

### Patch Changes

- c3486a5: Fix agent git cutover QA findings: dashboard runs now navigate to the created run, inbound email aliases preserve mixed-case organization qualifiers, sandbox source materializes under `/workspace/agent`, run artifact downloads use direct paths like `/files/eigenpal.lock`, wait-for-completion responses include source provenance, and CLI wait/watch commands exit nonzero for failed or cancelled runs.

## 0.6.0

### Patch Changes

- 2aeeaf2: Complete the agent Git cutover with pluralized agent CLI commands, source-ref run support, lockfile metadata, and regenerated SDK/docs surfaces.
- 2aeeaf2: Expose Git-backed agent source refs and public source automation APIs consistently across CLI docs and SDK facades.

## 0.5.9

### Major Changes

- c15ce88: Rename agent API calls to `/v1/agents` and scope execution helpers under their owning workflow or agent.

### Minor Changes

- d1d3260: `client.workflows.run` (and agent runs) now accept a Node readable stream (`fs.createReadStream('contract.pdf')`) as a file input, inferring the upload filename from the stream's path. Adds a `toFile(content, filename, mimeType?)` helper for attaching a filename to raw bytes (`Buffer`, `ArrayBuffer`, or `Blob`). Streams are drained to bytes before the request is sent, so a retried request can replay the body.

### Patch Changes

- 5909b21: Add execution-scoped agent feedback filters and expected artifact management to the API, CLI, and SDKs.
- 9905f7f: Fix the published SDKs so the README's default `baseUrl` works. 0.4.10
  shipped paths under `/v1/...` while the actual Next.js routes live at
  `/api/v1/...`, so every call from a freshly installed SDK either hit
  the marketing-site HTML (200 OK silently parsed as a workflow object)
  or 307'd to a redirect Python wouldn't follow. Now the OpenAPI spec
  emits `/api/v1/...` and the regenerated TS + Python clients call the
  real URLs without a `baseUrl: '.../api'` workaround.

  Also trims the v1 public surface so SDK consumers no longer see internal
  columns. The legacy app handlers spread the raw DB row, which dragged
  `tenantId`, `isBlock`, `currentHistoryId`, `evalConfigYaml`, `createdBy`,
  the full `currentVersion` object, `traceId`, `spanId`, `versionId`,
  `leaseId`, `workerId`, `definitionSnapshot`, `blockSnapshots`,
  `stepResults`, `evalScore`, `priority`, retry-chain pointers, etc. into
  typed SDK output. The v1 endpoints now wrap the legacy response with
  `pickPublicWorkflow` / `pickPublicWorkflowVersion` / `pickPublicExecution`
  helpers (forwarded via `forwardItem` / `forwardList`), so the wire shape
  matches the schema. `WorkflowSummary` is now
  `{ id, version, createdAt, updatedAt }` — `version` is the release tag
  string callers actually want, replacing the internal `currentHistoryId`.

  Heads-up: workflow `name` is no longer surfaced as a top-level field
  (it was previously leaked via `currentVersion.definition.name`). It is
  authoritative inside the YAML, so fetch it via
  `client.workflows.versions(id)[0].yamlContent` and parse, or treat the
  workflow `id` as the canonical identifier.

  Tightens response handling on both sides: the client throws
  `EigenpalError` whenever a response carries a non-JSON Content-Type
  (2xx or 4xx), so the next misconfigured `baseUrl` fails loudly with a
  "point baseUrl at your EigenPal instance root" message instead of
  silently returning string-as-object or surfacing a downstream
  `JSONDecodeError`.

  Renames the constructor: `Eigenpal` → `EigenpalClient` in both SDKs.
  The old name was ambiguous when imported alongside `EigenpalError` etc.
  and read awkwardly as `new Eigenpal(...)` next to the brand
  ("Eigenpal"); `EigenpalClient` matches the convention of every
  neighbouring class. No backwards-compat alias since 0.4.10 is fresh.

  Adds `bun sdk:smoke:local [ts|py|both]` — packs the local SDK as the
  exact tarball / wheel that ships, installs into a clean tmp workspace,
  and runs an end-to-end smoke against `EIGENPAL_BASE_URL`. Verifies the
  v1 paths resolve, the trimmed public shape is enforced on the wire,
  and the HTML-host guard fires.

  `defineRoute` rejects paths that do not start with `/api/` so the
  mismatch cannot reappear by accident.

## Unreleased

- Initial release.
- Coverage: workflow trigger (sync + async), execution polling, cancel, workflow & version listing.
- `Eigenpal` facade with API key auth, automatic retries on 5xx / 429 / network errors with `Retry-After` honoring, typed `EigenpalError` subclasses, and `workflows.executions.runAndWait()` for client-side polling.
