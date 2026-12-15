$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
$mutex = New-Object Threading.Mutex($false,'Local\JonAI-Ollama')
if (!$mutex.WaitOne(0)) { exit }
try {
  while ($true) {
    $node = Join-Path $env:LOCALAPPDATA 'JonAI\node.exe'
    & $node --env-file=.env.ollama scripts/ollama-bridge.mjs
    Start-Sleep -Seconds 10
  }
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
