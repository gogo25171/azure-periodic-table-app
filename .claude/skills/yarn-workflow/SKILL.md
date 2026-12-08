---
name: yarn-workflow
description: Use whenever you are about to run, add or explain a package-manager or check command in this repository (yarn install, yarn verify, a dependency upgrade, reading yarn check:deps, a failing pre-commit hook), or when Node.js is not installed and the checks must run through Docker and the project.sh / project.ps1 launchers.
---

# Yarn workflow

The commands and what they do are in [AGENTS.md](../../../AGENTS.md) (*Commands*) and
[docs/contributing/tooling.md](../../../docs/contributing/tooling.md). This skill is the
procedure around them.

## 1. Pick how to run yarn

1. `node --version` works: run `yarn <script>` directly.
2. No Node.js on the host (the owner's Windows machine has none): use Docker. The dev image
   gets a **copy** of the code, never a bind mount (a Google Drive checkout appears empty
   inside Docker), so it sees your working tree as it was when the image was built.
   - Full gate: `bash project.sh check` (Git Bash) or `.\project.ps1 check` (PowerShell),
     the same `yarn verify` as CI.
   - Any other read-only script (`yarn build`, `yarn test i18n`, `yarn validate:data --verbose`,
     `yarn detect:resources`):
     `docker compose -f docker/compose.yml -f docker/compose.dev.yml run --build --rm --no-deps -T app yarn <script>`
   - A script that **writes** into the repository (`yarn add:resource`, `yarn add:provider`,
     `yarn update:credits`, `yarn icons:sync`): its changes stay in the container. Run it in
     a named container (`run --name <n>` without `--rm`), `docker cp <n>:/usr/src/app/<file> <file>`
     for every file it reports, then `docker rm <n>`. On a local-disk checkout a bind mount
     is simpler:
     `MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/app" -v pt-node-modules:/app/node_modules -w /app node:22-alpine sh -c "yarn install --frozen-lockfile && yarn <script>"`
   - Several checkouts side by side: give each its own `COMPOSE_PROJECT_NAME` (and
     `APP_PORT` if you start the app). `bash project.sh clean` removes what you started.

## 2. Lockfile rules

- Never run `npm install` or an `npx` that writes a `package-lock.json`; delete one if it
  appears.
- CI and Docker install with `yarn install --frozen-lockfile`: a `package.json` change must
  come with its `yarn.lock` change in the same commit. After `yarn add <pkg>` (or `-D`),
  check the lockfile diff only touches what you expect.

## 3. Before committing

1. `yarn verify` (or the launcher `check`). With `yarn hooks:install`, `.githooks/pre-commit`
   runs the same gate, in Docker when Node is absent. Never `--no-verify` a red commit
   through; fix the cause.
2. A UI or config change: also `yarn build` (CI builds, the hook does not).
3. A new commit author: `yarn update:credits`, or CI fails on the contributors list.

## 4. Dependency upgrades

1. `yarn check:deps` (`--markdown` for a summary, `--fail-on high` to gate). `yarn audit`
   counts vulnerable *paths*, not packages.
2. One major version per commit (Next 15 → 16, Tailwind 3 → 4...), each with `yarn verify`
   and `yarn build` green. Patch and minor bumps can be grouped.
3. Update any version number quoted in `docs/` and `AGENTS.md` afterwards.
