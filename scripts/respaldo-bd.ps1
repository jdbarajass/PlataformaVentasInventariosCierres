# Respaldo completo de las bases de datos de las dos tiendas (YBMOTOCOM y YJBMOTOCOM).
#
# El plan gratis de Supabase NO hace copias de seguridad. Este script saca un volcado completo
# (estructura + datos + usuarios) con pg_dump y lo guarda en la carpeta de la nube que se indique.
# Con ese archivo se puede restaurar la base en cualquier momento (ver docs/USO_Y_RESPALDOS.md).
#
# Uso (PowerShell):   powershell -ExecutionPolicy Bypass -File scripts\respaldo-bd.ps1
#   -Aviso            muestra una ventana si algo falla (así lo corre la tarea programada).
# Para programarlo cada noche: scripts\programar-respaldo.ps1
#
# Configuración: archivo scripts\respaldo-bd.config.local (NO se sube a GitHub, *.local está en
# .gitignore). Lleva las contraseñas de las bases de datos, así que no se comparte. Formato:
#   DESTINO=C:\Users\USUARIO\OneDrive\Respaldos-Tiendas
#   GUARDAR=30
#   YBMOTOCOM=postgresql://postgres.ccoehayafcvfrnqnuhfa:CONTRASEÑA@aws-0-REGION.pooler.supabase.com:5432/postgres
#   YJBMOTOCOM=postgresql://postgres.agwjqetdlgmqtnepaqzj:CONTRASEÑA@aws-0-REGION.pooler.supabase.com:5432/postgres
# Las URL salen de Supabase → botón "Connect" → "Session pooler" (puerto 5432), con la contraseña
# de la base de datos puesta en lugar de [YOUR-PASSWORD] (tal cual, aunque tenga símbolos).
# GUARDAR = cuántos respaldos conservar por tienda (los más viejos se borran).
#
# Deja un registro de cada corrida en <DESTINO>\respaldos.log (sin contraseñas).
# Requiere pg_dump y pg_restore 17 o más nuevos (PostgreSQL command line tools).

param(
    [switch]$Aviso,
    [string]$Config = (Join-Path $PSScriptRoot 'respaldo-bd.config.local'),
    [int]$EsperaReintento = 60
)

$ErrorActionPreference = 'Stop'
$script:log = $null

function Write-Registro([string]$texto, [string]$color = 'Gray') {
    Write-Host $texto -ForegroundColor $color
    if ($script:log) {
        # OneDrive puede tener el archivo ocupado un momento: el registro nunca debe tumbar el respaldo.
        try { Add-Content -Path $script:log -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $texto" -Encoding UTF8 } catch {}
    }
}

function Stop-ConError([string]$texto) {
    Write-Registro "ERROR: $texto" 'Red'
    if ($Aviso) {
        # 0x10 = icono de error, 0x1000 = encima de las demás ventanas. Se cierra sola en 1 hora.
        try { (New-Object -ComObject WScript.Shell).Popup("El respaldo de las tiendas falló.`n`n$texto", 3600, 'Respaldo de las bases', 0x1010) | Out-Null } catch {}
    }
    exit 1
}

# Busca un programa de PostgreSQL: PATH, instalación estándar (la más nueva) o versión portátil.
function Find-Programa([string]$nombre) {
    $ruta = (Get-Command $nombre -ErrorAction SilentlyContinue).Source
    if ($ruta) { return $ruta }
    $ruta = Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\$nombre.exe" -ErrorAction SilentlyContinue |
        Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending |
        Select-Object -First 1 -ExpandProperty FullName
    if ($ruta) { return $ruta }
    $ruta = Join-Path $env:LOCALAPPDATA "Programs\pgsql17\bin\$nombre.exe"
    if (Test-Path $ruta) { return $ruta }
}

if (-not (Test-Path $Config)) { Stop-ConError "Falta $Config (ver el encabezado de este script)." }

$cfg = @{}
foreach ($line in Get-Content $Config -Encoding UTF8) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith('#')) { continue }
    $i = $t.IndexOf('=')
    if ($i -gt 0) { $cfg[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim() }
}

$destino = $cfg['DESTINO']
if (-not $destino) { Stop-ConError 'Falta DESTINO en la configuración.' }
$guardar = 30
if ($cfg['GUARDAR']) { $guardar = [math]::Max(1, [int]$cfg['GUARDAR']) }
# Al prender el PC, la unidad de la nube (p. ej. G: de Google Drive) puede tardar en aparecer.
$unidad = Split-Path $destino -Qualifier
foreach ($i in 1..10) {
    if (Test-Path "$unidad\") { break }
    if ($i -lt 10) { Start-Sleep -Seconds ([math]::Min(30, $EsperaReintento)) }
}
if (-not (Test-Path "$unidad\")) { Stop-ConError "No aparece la unidad $unidad. Abrir Google Drive (o la nube que se use) e iniciar sesión." }
try { New-Item -ItemType Directory -Force -Path $destino | Out-Null }
catch { Stop-ConError "No se pudo crear la carpeta ${destino}: $($_.Exception.Message)" }
$script:log = Join-Path $destino 'respaldos.log'

$pgDump = Find-Programa 'pg_dump'
$pgRestore = Find-Programa 'pg_restore'
if (-not $pgDump -or -not $pgRestore) {
    Stop-ConError 'No se encontró pg_dump. Instalar PostgreSQL 17 (solo "Command Line Tools").'
}

$fecha = Get-Date -Format 'yyyy-MM-dd_HHmm'
$fallas = @()
$hechos = 0
foreach ($tienda in @('YBMOTOCOM', 'YJBMOTOCOM')) {
    $url = $cfg[$tienda]
    if (-not $url) { Write-Registro "$tienda sin URL en la configuración; se omite." 'Yellow'; continue }

    if ($url -notmatch '^postgres(?:ql)?://([^:/@]+):(.+)@([^:/@]+):(\d+)/([^?]+)') {
        Write-Registro "  ERROR: la URL de $tienda no tiene la forma esperada." 'Red'
        $fallas += "${tienda}: la URL no tiene la forma esperada"
        continue
    }
    $usuario = $Matches[1]; $clave = $Matches[2]; $servidor = $Matches[3]; $puerto = $Matches[4]; $base = $Matches[5]
    $clave = $clave -replace '^\[(.*)\]$', '$1'
    if ($clave -in @('YOUR-PASSWORD', 'CONTRASEÑA') -or $servidor -match 'REGION') {
        Write-Registro "  ERROR: falta poner la contraseña o la URL real de $tienda en la configuración." 'Red'
        $fallas += "${tienda}: falta la contraseña o la URL real en respaldo-bd.config.local"
        continue
    }
    if ($clave -match '%[0-9A-Fa-f]{2}') { $clave = [uri]::UnescapeDataString($clave) }

    $carpeta = Join-Path $destino $tienda
    New-Item -ItemType Directory -Force -Path $carpeta | Out-Null
    $archivo = Join-Path $carpeta "${tienda}_$fecha.dump"

    $ok = $false
    $detalle = ''
    foreach ($intento in 1..3) {
        Write-Registro "Respaldando $tienda (intento $intento)..."
        # La clave va por variable de entorno para que no quede a la vista en la lista de procesos.
        $env:PGPASSWORD = $clave
        $env:PGCONNECT_TIMEOUT = '30'
        $ErrorActionPreference = 'Continue'
        # public = datos del negocio; auth = usuarios y contraseñas; storage = registro de las fotos.
        $salida = & $pgDump "--host=$servidor" "--port=$puerto" "--username=$usuario" "--dbname=$base" --no-password `
            --format=custom --no-owner --no-privileges `
            --schema=public --schema=auth --schema=storage "--file=$archivo" 2>&1 | ForEach-Object { "$_" }
        $codigo = $LASTEXITCODE
        $env:PGPASSWORD = $null
        $detalle = ($salida -join ' ').Replace($clave, '***')

        if ($codigo -eq 0 -and (Test-Path $archivo)) {
            # Comprobar que el archivo se puede leer y que trae los datos del negocio y los usuarios.
            $lista = & $pgRestore --list $archivo 2>&1 | ForEach-Object { "$_" }
            $tablas = @($lista | Where-Object { $_ -match ' TABLE DATA public ' }).Count
            $usuarios = @($lista | Where-Object { $_ -match ' TABLE DATA auth users ' }).Count
            if ($LASTEXITCODE -eq 0 -and $tablas -gt 0 -and $usuarios -gt 0) { $ok = $true }
            else { $detalle = 'el archivo quedó incompleto' }
        }
        $ErrorActionPreference = 'Stop'
        if ($ok) { break }
        if (Test-Path $archivo) { Remove-Item $archivo -Force -Confirm:$false }
        Write-Registro "  Falló: $detalle" 'Yellow'
        # Clave mala: no insistir, porque Supabase bloquea la conexión tras varios intentos.
        if ($detalle -match 'authentication failed|tenant/user .* not found|Tenant or user not found') { break }
        if ($intento -lt 3) { Start-Sleep -Seconds $EsperaReintento }
    }

    if (-not $ok) {
        Write-Registro "  ERROR: el respaldo de $tienda falló." 'Red'
        $fallas += "${tienda}: $detalle"
        continue
    }
    $hechos++
    $mb = [math]::Round((Get-Item $archivo).Length / 1MB, 2)
    Write-Registro "  OK: $archivo ($mb MB, $tablas tablas)" 'Green'

    # Conservar solo los últimos $guardar respaldos de esta tienda.
    Get-ChildItem $carpeta -Filter "${tienda}_*.dump" | Sort-Object Name -Descending |
        Select-Object -Skip $guardar | ForEach-Object { Remove-Item $_.FullName -Force -Confirm:$false }
}

if ($fallas.Count -gt 0) { Stop-ConError ($fallas -join "`n") }
if ($hechos -eq 0) { Stop-ConError 'No hay ninguna tienda en la configuración.' }
Write-Registro 'Respaldo terminado.' 'Green'
