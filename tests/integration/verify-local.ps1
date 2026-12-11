$ErrorActionPreference = 'Stop'
$env:SUPABASE_TELEMETRY_DISABLED = '1'
Push-Location (Join-Path $PSScriptRoot '../..')
try {
    $status = supabase status -o json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$status.SERVICE_ROLE_KEY -or !$status.ANON_KEY) {
        throw 'Local Supabase must be running with API keys available.'
    }
    if (([uri]$status.API_URL).Host -notin '127.0.0.1','localhost') {
        throw 'Expected a local Supabase API URL.'
    }
    $env:SUPABASE_URL = $status.API_URL
    $env:SUPABASE_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
    $env:SUPABASE_ANON_KEY = $status.ANON_KEY
    Get-Content -Raw tests/integration/local-access.sql | docker exec -i supabase_db_Vice_Agent-balaji psql -U postgres -d postgres -v ON_ERROR_STOP=1
    if ($LASTEXITCODE) { throw 'Table access verification failed.' }
    npm --workspace backend run provision:storage
    if ($LASTEXITCODE) { throw 'Storage provisioning failed.' }
    node tests/integration/local-storage.mjs
    if ($LASTEXITCODE) { throw 'Storage access verification failed.' }
} finally {
    Pop-Location
}
