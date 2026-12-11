param([ValidateSet('index','search','test','chat-test','ui','visual-test','memory-test')] [string]$Action='test',[string]$Query,[string[]]$DocumentIds)
$ErrorActionPreference='Stop'
$env:SUPABASE_TELEMETRY_DISABLED='1'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    if (!$env:VISION_PYTHON) {
        $runtimePath = Join-Path $HOME '.cache/codex-runtimes/codex-primary-runtime/selected-framework'
        if (Test-Path $runtimePath) {
            $pythonPath = Join-Path (Get-Content $runtimePath -First 1) 'dependencies/python/python.exe'
            if (Test-Path $pythonPath) { $env:VISION_PYTHON = $pythonPath }
        }
    }
    $settings=supabase status -o json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw 'Local Supabase unavailable' }
    $env:DATABASE_URL=$settings.DB_URL
    $env:SUPABASE_URL=$settings.API_URL
    $env:SUPABASE_SERVICE_ROLE_KEY=$settings.SERVICE_ROLE_KEY
    if ($Action -eq 'memory-test') { node tests/integration/memory.mjs }
    elseif ($Action -eq 'visual-test') { node tests/integration/vision.mjs }
    elseif ($Action -eq 'ui') { node backend/local-ui.mjs }
    elseif ($Action -eq 'chat-test') { node tests/integration/chat.mjs }
    elseif ($Action -eq 'test') { node tests/integration/retrieval.mjs }
    else { node backend/hybrid.mjs $Action $Query @DocumentIds }
    if ($LASTEXITCODE) { throw 'Retrieval command failed' }
} finally { Pop-Location }





