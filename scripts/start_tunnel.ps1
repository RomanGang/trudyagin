${ErrorActionPreference} = 'Continue'

# Prepare log path
$log = Join-Path (Get-Location) 'tunnel.log'
Remove-Item -ErrorAction SilentlyContinue $log

# Run ssh tunnel in foreground so the process stays alive under PM2
# Output is tee'd to the log file, PM2 logs will also show the public URL line
& ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=30 -R 80:localhost:3000 nokey@localhost.run 2>&1 | Tee-Object -FilePath $log
