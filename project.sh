#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'HELP'
Usage: bash project.sh [dev|prod|start|build|check|stop|clean|restart|status|logs|help]
  dev       Start with live reload (watches src/ and public/)
  prod      Verify, build and start in production (alias: start)
  build     Verify and build the production image
  check     Run lint, types, tests and data checks
  stop      Stop the app
  clean     Remove the containers, network, data volume and project images
  restart   Restart the existing app in its current mode
  status    List the app container and its health
  logs      Follow the app logs (Ctrl+C to leave)
Default port: 3000. Set APP_PORT to use another host port.
HELP
}

if (( $# > 1 )); then usage >&2; exit 2; fi
action=${1:-help}
case "$action" in
  help|-h|--help) usage; exit 0 ;;
  dev|prod|start|build|check|stop|clean|restart|status|logs) ;;
  *) usage >&2; exit 2 ;;
esac

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null; then
  echo 'Install Docker with the Compose plugin to use this launcher.' >&2
  exit 1
fi
if ! docker info --format '{{.ServerVersion}}' >/dev/null; then
  echo 'Start the Docker engine and retry.' >&2
  exit 1
fi
compose=(docker compose -f docker/compose.yml)
if [[ $action == dev || $action == check ]]; then compose+=(-f docker/compose.dev.yml); fi
"${compose[@]}" config --quiet

case "$action" in
  dev|prod|start) "${compose[@]}" up --build --detach --wait --wait-timeout 300 app ;;
  build) "${compose[@]}" build app ;;
  check) "${compose[@]}" run --build --rm --no-deps -T app yarn verify ;;
  stop) "${compose[@]}" stop app ;;
  clean)
    "${compose[@]}" down --volumes --remove-orphans
    project=${COMPOSE_PROJECT_NAME:-periodic-table}
    images=$(docker image ls --quiet --filter "reference=$project-app" --filter "reference=$project-app-dev" | sort -u)
    if [[ -n $images ]]; then
      # shellcheck disable=SC2086 # one image id per word
      docker image rm --force $images
    fi
    echo 'Containers, network, data volume and project images removed.' ;;
  restart)
    container=$("${compose[@]}" ps --all --quiet app)
    if [[ -z $container ]]; then echo 'Start the app with dev or prod first.' >&2; exit 1; fi
    "${compose[@]}" restart app
    "${compose[@]}" start --wait --wait-timeout 300 app ;;
  status) "${compose[@]}" ps --all app ;;
  logs) "${compose[@]}" logs --tail 80 --follow app ;;
esac
case "$action" in
  dev|prod|start|restart)
    address=$("${compose[@]}" port app 3000)
    address=${address%%$'\n'*}
    url="http://localhost:${address##*:}"
    printf '\nApp ready: %s\n' "$url" ;;
esac
if [[ $action == dev ]]; then
  echo 'Watching src/ and public/ for changes (Ctrl+C stops watching, the app keeps running).'
  status=0
  "${compose[@]}" watch --no-up app || status=$?
  printf '\nFile sync stopped (exit code %s). The app is still running at %s\n' "$status" "$url"
  echo 'Run dev again to resume syncing, stop to stop the app or clean to remove everything.'
fi
