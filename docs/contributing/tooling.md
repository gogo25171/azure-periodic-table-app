# Tooling and CI

## Local commands

| Command | What it does |
| --- | --- |
| `yarn verify` | Lint, TypeScript, tests and provider data — the same gate as CI. |
| `yarn test` | Unit tests (`node --test`, no test framework to install). |
| `yarn gh:check` | `yarn verify`, then the GitHub Actions status of the current branch. |
| `yarn gh:check --local` | Local checks only (used by the git hook). |
| `yarn gh:check --remote` | GitHub Actions status only. |
| `yarn gh:check --watch` | Follows the latest run until it finishes. |
| `yarn validate:data` | Provider dataset checks ([rules](../features/admin.md)). |
| `yarn validate:data --online` | The same, plus the collected Terraform releases against the registry (network). |
| `yarn check:deps` | Outdated packages and known vulnerabilities. |
| `yarn add:resource` | Guided creation of a resource. |
| `yarn add:provider` | Scaffolds a new cloud provider. |
| `yarn update:credits` | Rebuilds the contributors list from the git history. |

`yarn gh:check` needs the [GitHub CLI](https://cli.github.com/) for the remote
part (`gh auth login` once). Without it, the local checks still run.

## Git hook

```bash
yarn hooks:install     # git config core.hooksPath .githooks
```

`.githooks/pre-commit` runs lint, the TypeScript check, the tests and the data
checks before each commit. Bypass it once with `git commit --no-verify`.

!!! tip "pre-commit or pre-push?"
    `pre-commit` runs on **every commit**, `pre-push` runs **once per push**.
    Renaming `.githooks/pre-commit` to `.githooks/pre-push` switches to the
    lighter cadence — the command inside the hook is identical.

## Workflows

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | every push, pull requests | Lint, types, tests, data checks, build, contributors list. |
| `dependency-check.yml` | weekly (Monday 06:00 UTC), manual, changes to the lockfile | Writes the outdated packages and advisories to the job summary. |
| `docs.yml` | changes under `docs/` or `mkdocs.yml` | Builds MkDocs in strict mode and deploys to GitHub Pages. |
| `run-code-collector.yml` | weekly (Sunday 00:00 UTC), manual, changes under `python/` | Runs the collector tests, refreshes the Terraform snippets, `sync.json` and `changelog.json`, and opens a pull request ([details](../features/provider-versions.md)). |
| `docker-build.yml` | changes under `docker/` | Builds and pushes the Docker image. |

## Tests

The suite runs on the **built-in Node.js test runner** — no Jest, no Vitest, no
extra dependency:

```bash
yarn test                        # everything
yarn test i18n                   # only the files whose name matches "i18n"
node --test tests/i18n.test.mjs  # a single file
```

`yarn test` goes through `scripts/run-tests.mjs`, which lists the files itself:
`node --test "tests/**"` needs the glob support of Node 22 while CI runs Node
20, and `node --test tests` fails on Windows.

| File | What it protects |
| --- | --- |
| `tests/data-audit.test.mjs` | The datasets: no audit error, unique ids, prefixes, known categories, https URLs, right Terraform namespace. |
| `tests/edit-data-file.test.mjs` | The parser behind `yarn add:resource`, which rewrites real source files. |
| `tests/i18n.test.mjs` | Dictionary parity between languages, no empty string, matching placeholders. |
| `tests/config.test.mjs` | The environment variable defaults of the header and the branding block. |
| `tests/snippet-versions.test.mjs` | Provider, resource type and API version read from `terraformUrl` and the Bicep/ARM snippets. |
| `tests/provider-sync.test.mjs` | The `sync.json` / `changelog.json` helpers, the sync audit rules and the committed files. |
| `tests/admin-sync.test.mjs` | The server reads of those files and the report of the admin dashboard, on fixtures. |
| `tests/relative-time.test.mjs` | The dates of the admin dashboard and the resource sheet, which must not throw on an unreadable value. |
| `tests/scheduled-tasks.test.mjs` | The cron workflows listed in `/admin` (kept in step with `.github/workflows`), next runs, GitHub answers. |

Tests load the TypeScript sources directly through `scripts/lib/load-ts.mjs`,
so they always run against the real code rather than a copy.

The weekly scheduled workflows are listed with their schedule in
`src/lib/scheduled-tasks.ts` (`SCHEDULED_WORKFLOWS`), which feeds the
*Scheduled tasks* section of `/admin`: add a workflow there when you add a
`schedule:` trigger, the test fails otherwise.

## Collector tests (Python)

The snippet collectors have their own offline suite under `python/tests`
(standard `unittest`, no extra dependency). The network is replaced by fakes,
including one provider collected end to end:

```bash
cd python
pip install -r requirements.txt
python -m unittest discover -s tests
```

| File | What it protects |
| --- | --- |
| `python/tests/test_collectors.py` | CHANGELOG parser layouts and subjects, resource types, snippet extraction and substitutions, text helpers, deprecation notices, `sync.json` bookkeeping. |
| `python/tests/test_collector_io.py` | HTTP retries, files, run classification, history, release and tag lookups, CHANGELOG discovery, full `collect_cloud` runs, including the providers skipped when the registry or the tag lookup fails. |

`run-code-collector.yml` runs them before collecting, so a pull request
touching `python/` is tested too. Without Python on the host:

```bash
docker run --rm -v "$PWD/python:/w" -w /w python:3.12-slim \
  sh -c "pip install -q -r requirements.txt && python -m unittest discover -s tests"
```

## Dependency reports

```bash
yarn check:deps                     # human readable
yarn check:deps --markdown          # what CI writes in the job summary
yarn check:deps --json
yarn check:deps --fail-on high      # exit code 1 on high or critical advisories
```

The script uses `yarn outdated` and `yarn audit`: the repository has **no**
`package-lock.json` (it is git-ignored), because an npm lockfile would drift
from `yarn.lock`. Note that `yarn audit` counts vulnerable dependency *paths*,
not packages, so its numbers look higher than GitHub's.
