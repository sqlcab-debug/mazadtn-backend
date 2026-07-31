# restart.ps1
Write-Host "Arrêt des processus Node existants..." -ForegroundColor Yellow
taskkill /IM node.exe /F 2>$null
Start-Sleep -Seconds 2
Write-Host "Démarrage du backend..." -ForegroundColor Green
npm start