# Programa el respaldo de las bases (scripts\respaldo-bd.ps1) todos los días en este PC.
#
# Uso (PowerShell):   powershell -ExecutionPolicy Bypass -File scripts\programar-respaldo.ps1
#   -Hora 21:00       cambia la hora.    -Quitar   borra la tarea (no borra respaldos).
#
# Si el PC está apagado a esa hora, se corre solo cuando se vuelva a encender e iniciar sesión.
# No pide permisos de administrador. Programarlo en UN solo PC es suficiente.

param([string]$Hora = '21:00', [switch]$Quitar)

$ErrorActionPreference = 'Stop'
$nombre = 'Respaldo bases tiendas'

if ($Quitar) {
    Unregister-ScheduledTask -TaskName $nombre -Confirm:$false
    Write-Host 'Tarea borrada.' -ForegroundColor Green
    exit 0
}

$script = Join-Path $PSScriptRoot 'respaldo-bd.ps1'
$accion = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`" -Aviso"
$cuando = New-ScheduledTaskTrigger -Daily -At $Hora
$opciones = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$quien = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $nombre -Action $accion -Trigger $cuando -Settings $opciones -Principal $quien `
    -Description 'Copia diaria de las bases de YBMOTOCOM y YJBMOTOCOM (scripts\respaldo-bd.ps1).' -Force | Out-Null

$info = Get-ScheduledTaskInfo -TaskName $nombre
Write-Host "Programado. Próxima corrida: $($info.NextRunTime)" -ForegroundColor Green
