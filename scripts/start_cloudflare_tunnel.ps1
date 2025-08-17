$ErrorActionPreference = 'SilentlyContinue'

# Prepare paths
$root = Get-Location
$exe = Join-Path $root 'cloudflared.exe'
$log = Join-Path $root 'tunnel_cf.log'
Remove-Item -ErrorAction SilentlyContinue $log

if (!(Test-Path $exe)) {
    Write-Output 'NO_EXEC'
    exit 1
}

# Start cloudflare quick tunnel in background job
$sb = {
    param($exePath, $logPath)
    & $exePath tunnel --no-autoupdate --url http://localhost:3000 2>&1 | Tee-Object -FilePath $logPath
}
Start-Job -ScriptBlock $sb -ArgumentList $exe, $log | Out-Null

# Wait until URL appears in the log
$deadline = (Get-Date).AddSeconds(25)
$url = $null
while ((Get-Date) -lt $deadline) {
    if (Test-Path $log) {
        $m = Select-String -Path $log -Pattern 'https://[a-zA-Z0-9\-]+\.trycloudflare\.com' | Select-Object -Last 1
        if ($m) {
            $url = $m.Matches.Value
            break
        }
    }
    Start-Sleep -Milliseconds 500
}

if ($url) {
    Write-Output $url
} else {
    Write-Output 'NO_URL'
}

