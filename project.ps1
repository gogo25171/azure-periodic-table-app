param([string]$Action = 'help')

$ErrorActionPreference = 'Stop'
$usage = @'
Usage: .\project.ps1 [dev|prod|start|build|check|stop|clean|restart|status|logs|help]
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
'@
if ($args.Count -gt 0) { Write-Output $usage; exit 2 }
if ($Action -in 'help', '-h', '--help') { Write-Output $usage; exit 0 }
if ($Action -notin 'dev','prod','start','build','check','stop','clean','restart','status','logs') {
    Write-Output $usage
    exit 2
}

Push-Location -LiteralPath $PSScriptRoot
try {
    if (!(Get-Command docker -CommandType Application -ErrorAction SilentlyContinue)) {
        throw 'Install Docker with the Compose plugin to use this launcher.'
    }
    docker compose version | Out-Null
    if ($LASTEXITCODE) { throw 'Install the Docker Compose plugin to use this launcher.' }
    docker info --format '{{.ServerVersion}}' | Out-Null
    if ($LASTEXITCODE) { throw 'Start the Docker engine and retry.' }

    $compose = @('compose','-f','docker/compose.yml')
    if ($Action -in 'dev','check') { $compose += @('-f','docker/compose.dev.yml') }
    function Invoke-Compose {
        & docker @compose @args
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
    }
    Invoke-Compose config --quiet
    switch ($Action) {
        { $_ -in 'dev','prod','start' } { Invoke-Compose up --build --detach --wait --wait-timeout 300 app }
        'build'   { Invoke-Compose build app }
        'check'   { Invoke-Compose run --build --rm --no-deps -T app yarn verify }
        'stop'    { Invoke-Compose stop app }
        'clean'   {
            Invoke-Compose down --volumes --remove-orphans
            $project = if ($env:COMPOSE_PROJECT_NAME) { $env:COMPOSE_PROJECT_NAME } else { 'periodic-table' }
            $images = @(& docker image ls --quiet --filter "reference=$project-app" --filter "reference=$project-app-dev" | Sort-Object -Unique)
            if ($LASTEXITCODE) { exit $LASTEXITCODE }
            if ($images.Count) {
                & docker image rm --force @images
                if ($LASTEXITCODE) { exit $LASTEXITCODE }
            }
            Write-Output 'Containers, network, data volume and project images removed.'
        }
        'restart' {
            $container = Invoke-Compose ps --all --quiet app
            if (!$container) { throw 'Start the app with dev or prod first.' }
            Invoke-Compose restart app
            Invoke-Compose start --wait --wait-timeout 300 app
        }
        'status'  { Invoke-Compose ps --all app }
        'logs'    { Invoke-Compose logs --tail 80 --follow app }
    }
    if ($Action -in 'dev','prod','start','restart') {
        # Capture the whole output: cutting the pipeline short would stop docker
        # and leave a non-zero exit code.
        $address = @(& docker @compose port app 3000)
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
        $url = 'http://localhost:' + ($address[0] -split ':')[-1]
        Write-Output ''
        Write-Output "App ready: $url"
    }
    if ($Action -eq 'dev') {
        Write-Output 'Watching src/ and public/ for changes (Ctrl+C stops watching, the app keeps running).'
        & docker @compose watch --no-up app
        Write-Output ''
        Write-Output "File sync stopped (exit code $LASTEXITCODE). The app is still running at $url"
        Write-Output 'Run dev again to resume syncing, stop to stop the app or clean to remove everything.'
    }
} finally {
    Pop-Location
}
