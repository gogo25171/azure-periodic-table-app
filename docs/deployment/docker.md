# Deploy with Docker

## Prerequisites

- [Docker](https://docs.docker.com/engine/install/) installed on your machine.

## How the Docker setup works

Everything lives in the `docker/` folder, and the build context is always the
repository root.

| File | Role |
| --- | --- |
| `docker/Dockerfile` | Two stage image: `development` and `production`. |
| `docker/Dockerfile.dockerignore` | Keeps `node_modules`, `.next`, `.git`, `.env*` (except `.env.example`), `site` and `vendor` out of the build context. |
| `docker/compose.yml` | Base Compose project `periodic-table` with the `app` and `docs` services. |
| `docker/compose.dev.yml` | Development overlay for `app`, added on top of `compose.yml`. |
| `project.ps1`, `project.sh` | Launchers that pick the right Compose files and wait for the app. |

### The image

Both stages start from `node:22-alpine`, the Node.js version used by CI.

1. **`development`**: sets `/usr/src/app` as working directory, copies
   `package.json` and `yarn.lock`, runs `yarn install --frozen-lockfile`, then
   copies the rest of the code (`COPY . .`). It starts `yarn dev --hostname
   0.0.0.0` on port 3000. Copying the dependency files first lets Docker reuse
   the install layer while they do not change.
2. **`production`**: builds on `development`, runs `yarn verify` and
   `yarn build`, and starts `yarn start`. A failing lint, type check, test or
   data check therefore fails the image build.

### The Compose services

**`app`** builds the image above. It reads server side variables from the
root `.env` at run time (`env_file`, optional), publishes
`${APP_PORT:-3000}` on container port 3000 and restarts unless stopped.
Its healthcheck runs `node -e "fetch('http://127.0.0.1:3000/')"` inside the
container: the container becomes `healthy` when the home page answers with
a success status. Docker checks every 10 s, gives up a check after 10 s,
ignores failures during the first 90 s, then marks the container `unhealthy`
after 5 failures in a row. Without `compose.dev.yml` it uses the
`production` stage.

It also sets `DATA_DIR=/var/lib/periodic-table` and mounts the named volume
`app-data` there, so what the admin page changes (runtime settings, API token
hashes, call log; see
[Access, tokens and runtime settings](../features/access-control.md))
survives a rebuild or a new container. `docker compose down` keeps the volume;
`down --volumes` (and the `clean` action of the launchers) deletes it, which
brings back the environment defaults and revokes the tokens created from the
admin page.

**`docs`** serves this documentation with `mkdocs serve` on
<http://localhost:8000>. It runs `python:3.12` with the repository
bind-mounted on `/repo` and disables the git dates plugin to keep rebuilds
fast. The launchers do not start it: run
`docker compose -f docker/compose.yml up -d docs`.

**`compose.dev.yml`** switches `app` to the `development` stage and the
`periodic-table-app-dev` image (the prefix follows `COMPOSE_PROJECT_NAME`).
It does **not** bind-mount the sources: Docker Desktop cannot read some
synced or virtual drives, such as Google Drive for desktop (`G:\Mon Drive`),
and a mounted folder then shows up empty in the container, which hides the
code copied into the image. Instead it declares `develop.watch` rules:

| Path | Action |
| --- | --- |
| `src/` | Changed files are copied into `/usr/src/app/src`. |
| `public/` | Changed files are copied into `/usr/src/app/public`. |
| `package.json`, `yarn.lock` | The image is rebuilt and the container replaced. |

Next.js then sees the copied files and hot reloads the page. Dependencies and
the `.next` build output stay inside the container.

## Local launchers

With Docker running and a recent Compose release that supports
`docker compose watch --no-up`, use
`bash project.sh help` or `.\project.ps1 help` to list the actions. The
launchers move to the repository root, check the engine and the Compose
configuration (`docker compose config --quiet`), then act on the `app`
service only.

| Action | Compose files | What happens |
| --- | --- | --- |
| `dev` | `compose.yml` + `compose.dev.yml` | Builds the `development` image, starts the container in the background, waits up to 300 s for `healthy`, prints the app URL (`http://localhost:<port>`), then stays in the foreground with `docker compose watch --no-up app`. If the sync stops on its own, the launcher says so with the exit code. |
| `prod`, `start` | `compose.yml` | Builds the `production` image (so runs `yarn verify` and `yarn build`), starts it in the background, waits up to 300 s for `healthy` and prints the app URL. |
| `build` | `compose.yml` | Builds the `production` image without starting it. |
| `check` | `compose.yml` + `compose.dev.yml` | Builds the `development` image and runs `yarn verify` in a disposable container. |
| `stop` | `compose.yml` | Stops the container but keeps it. |
| `clean` | `compose.yml` | Removes the `app` and `docs` containers, the network, the `app-data` volume (runtime settings, created tokens, call log) and anonymous volumes, and the `<project>-app` and `<project>-app-dev` images. The `node` and `python` base images and the build cache stay. |
| `restart` | `compose.yml` | Restarts the existing container in its current mode, waits for `healthy` and prints the app URL. |
| `status`, `logs` | `compose.yml` | `docker compose ps` and the last 80 log lines, followed. |

`stop`, `clean`, `restart`, `status` and `logs` act on the existing `app` container,
whichever mode started it.

In `dev`, **Ctrl+C only stops the file sync**: the app keeps running on the
last synced code. Run `dev` again to resume syncing, or `stop` to stop the
app. Code changed while nothing was syncing reaches the container on the next
`dev`, because the image is rebuilt from the current files. Docker reuses
successful layers for unchanged inputs, so a rebuild without dependency
changes only repeats the final `COPY`.

To use port 3100, set `$env:APP_PORT = '3100'` in PowerShell or
`export APP_PORT=3100` in Bash before starting. When running another checkout
alongside this one, also set a distinct `COMPOSE_PROJECT_NAME` for all
commands in that checkout.

## Troubleshooting

`container periodic-table-app-1 is unhealthy` means the healthcheck kept
failing, usually because the app crashed at startup and is being restarted.
Look at the reason first:

```bash
docker compose -f docker/compose.yml logs --tail 80 app
docker inspect --format '{{json .State.Health}}' periodic-table-app-1
```

- `Couldn't find any pages or app directory`: the container does not see
  `src/`. Check what it contains with
  `docker compose -f docker/compose.yml -f docker/compose.dev.yml run --rm --no-deps --entrypoint ls app -la src`.
  An empty folder means a bind mount of an unreadable drive hides the code;
  the current `compose.dev.yml` avoids that by using `watch`.
- No `Syncing` line in the `dev` terminal after saving a file: the drive does
  not report file changes to Windows (possible on synced drives). Run `dev`
  again to rebuild with your changes, or move the repository to a local disk,
  ideally the WSL 2 file system (`\\wsl.localhost\<distro>\home\<user>`),
  which is also the fastest option with Docker Desktop.

## Using the published image

```bash
docker pull onwardplatforms/azure-periodic-table-dockerversion
docker run -d -p 3000:3000 onwardplatforms/azure-periodic-table-dockerversion
docker ps
```

The application answers on <http://localhost:3000>.

## Building the image yourself

The `docker/Dockerfile` builds from Node.js 22 (the version used by CI) and
runs `yarn verify` and `yarn build`, then serves with `yarn start`:

```bash
docker build -f docker/Dockerfile -t cloud-periodic-table .
docker run -d -p 3000:3000 cloud-periodic-table
```

## Environment variables

`NEXT_PUBLIC_*` variables are inlined **during the build**, so they must be
passed as build arguments, not at run time. Server side variables such as
`ADMIN_PASSWORD` are read at run time:

```bash
docker run -d -p 3000:3000 \
  -e ADMIN_PASSWORD=a-long-random-password \
  cloud-periodic-table
```

To keep what the admin page changes, give the container a volume and point
`DATA_DIR` at it:

```bash
docker run -d -p 3000:3000 \
  -e ADMIN_PASSWORD=a-long-random-password \
  -e DATA_DIR=/var/lib/periodic-table \
  -v periodic-table-data:/var/lib/periodic-table \
  cloud-periodic-table
```

The switches of the MCP server, the REST API and the chat (`MCP_ENABLED`,
`API_ENABLED`, `CHAT_ENABLED`...) are read at run time too: no rebuild needed.

To change a public variable, add it to the `Dockerfile` before `yarn build`
(`ENV NEXT_PUBLIC_SITE_URL=...`) and rebuild the image. The list is documented
in the [environment variables reference](../reference/environment-variables.md).

## Automated build

The `docker-build.yml` workflow rebuilds and pushes the image when a file under
`docker/` changes on `main`. It needs the `DOCKER_USERNAME` and
`DOCKER_PASSWORD` repository secrets.
