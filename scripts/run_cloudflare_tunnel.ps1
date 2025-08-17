$ErrorActionPreference = 'Stop'

$exe = Join-Path (Get-Location) 'cloudflared.exe'
if (!(Test-Path $exe)) {
    Write-Error "cloudflared.exe not found. Download it to the project root."
    exit 1
}

& $exe tunnel --url http://localhost:3000
