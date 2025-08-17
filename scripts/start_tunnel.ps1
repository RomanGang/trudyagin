$ErrorActionPreference = 'SilentlyContinue'

# Stop previous ssh processes (if any)
Get-Process ssh -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 300

# Prepare log path
$log = Join-Path (Get-Location) 'tunnel.log'
Remove-Item -ErrorAction SilentlyContinue $log

# Start ssh tunnel job (anonymous, no password)
$sb = {
    param($logPath)
    & ssh -o StrictHostKeyChecking=no -R 80:localhost:3000 nokey@localhost.run 2>&1 | Tee-Object -FilePath $logPath
}
Start-Job -ScriptBlock $sb -ArgumentList $log | Out-Null

# Wait until URL appears in the log
$deadline = (Get-Date).AddSeconds(15)
$url = $null
while ((Get-Date) -lt $deadline) {
    if (Test-Path $log) {
        $m = Select-String -Path $log -Pattern 'https://[a-z0-9]+\.lhr\.life' | Select-Object -Last 1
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

