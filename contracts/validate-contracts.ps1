$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$authSpec = Join-Path $PSScriptRoot 'openapi\auth-v1.yaml'
$paymentsSpec = Join-Path $PSScriptRoot 'openapi\payments-v1.yaml'

Push-Location $repositoryRoot
try {
    & npx --yes @redocly/cli lint $authSpec $paymentsSpec
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }

    $specPaths = @()
    foreach ($spec in @($authSpec, $paymentsSpec)) {
        foreach ($line in Get-Content $spec) {
            if ($line -match '^\s{2}(/[^:]+):\s*$') {
                $specPaths += $Matches[1]
            }
        }
    }
    foreach ($path in $specPaths) {
        if ($path -ne '/.well-known/jwks.json' -and -not $path.StartsWith('/v1/')) {
            throw "Unversioned OpenAPI path: $path"
        }
    }

    $compose = Get-Content (Join-Path $repositoryRoot 'docker-compose.yml') -Raw
    $gatewayPaths = [regex]::Matches($compose, 'Path(?:Prefix)?\(`([^`]+)`\)') |
        ForEach-Object { $_.Groups[1].Value } |
        Sort-Object -Unique
    foreach ($path in $gatewayPaths) {
        if ($path -ne '/.well-known/jwks.json' -and -not $path.StartsWith('/v1/')) {
            throw "Unversioned Traefik route: $path"
        }
    }

    foreach ($schema in @(
        (Join-Path $PSScriptRoot 'events\auth-events.schema.json'),
        (Join-Path $PSScriptRoot 'events\payments-events.schema.json')
    )) {
        Get-Content $schema -Raw | ConvertFrom-Json | Out-Null
    }

    & mvn -f services/auth-service/pom.xml test
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }

    & mvn -f services/payment-service/pom.xml test
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
}
finally {
    Pop-Location
}
