<#
.SYNOPSIS
  Carga los contornos de intensidad ShakeMap descargados en PostGIS
  (seismic.shakemap_contour) y calcula la poblacion expuesta por nivel MMI
  (seismic.event_intensity_exposure).

.DESCRIPTION
  Pasos 6 y 7 del plan de la entrega 3 (docs/PLAN_ENTREGA3.md, 6.2 y 6.3).

    1. Recorre data\raw\usgs_shakemap\<id>\ (lo deja ahi
       scripts\download_usgs_shakemaps.py) y arma un VRT de GDAL que une las
       capas mi.shp de todos los sismos en una sola, con el id del sismo como
       columna (OGRVRTUnionLayer).
    2. Con el ogr2ogr de QGIS importa esa capa al esquema temporal
       shakemap_staging (franjas cada 0,2 de MMI).
    3. Guarda la version de cada ShakeMap (info.json) en shakemap_staging.info.
    4. Ejecuta db\load_shakemaps.sql: pasa los contornos al modelo, calcula la
       poblacion expuesta y borra shakemap_staging, en una transaccion.

  Es repetible: volver a ejecutarlo reemplaza los datos sin duplicarlos.

.EXAMPLE
  PowerShell -ExecutionPolicy Bypass -File .\scripts\load_shakemaps_postgis.ps1

.EXAMPLE
  # Poblacion expuesta solo desde MMI VI (mas rapido)
  PowerShell -ExecutionPolicy Bypass -File .\scripts\load_shakemaps_postgis.ps1 -MinMmi 6
#>
[CmdletBinding()]
param(
    [string]$ShakemapDir,                # Por defecto data\raw\usgs_shakemap
    [string]$QgisRoot,                   # Opcional: carpeta de QGIS (si no, se detecta)
    [string]$PgBin = 'C:\Program Files\PostgreSQL\18\bin',
    [int]$MinMmi = 4                     # Nivel desde el que se calcula la poblacion expuesta
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$Schema = 'shakemap_staging'
$loadSql = Join-Path $RepoRoot 'db\load_shakemaps.sql'
if (-not $ShakemapDir) { $ShakemapDir = Join-Path $RepoRoot 'data\raw\usgs_shakemap' }

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }

function Read-DotEnv([string]$Path) {
    $result = @{}
    foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
        $t = $line.Trim()
        if ($t -eq '' -or $t.StartsWith('#')) { continue }
        $i = $t.IndexOf('=')
        if ($i -lt 1) { continue }
        $result[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
    }
    return $result
}

function Find-QgisRoot {
    $found = foreach ($b in @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }) {
        Get-ChildItem -LiteralPath $b -Directory -Filter 'QGIS*' -ErrorAction SilentlyContinue |
            Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin\ogr2ogr.exe') } |
            ForEach-Object {
                $v = [version]'0.0.0'
                if ($_.Name -match '(\d+\.\d+\.\d+)') { $v = [version]$Matches[1] }
                [pscustomobject]@{ Path = $_.FullName; Version = $v }
            }
    }
    if (Test-Path -LiteralPath 'C:\OSGeo4W\bin\ogr2ogr.exe') { $found = @($found) + [pscustomobject]@{ Path = 'C:\OSGeo4W'; Version = [version]'0.0.0' } }
    if (-not $found) { return $null }
    return (@($found) | Sort-Object Version -Descending | Select-Object -First 1).Path
}

# ================================================================ INICIO
Write-Step 'Buscando los ShakeMap descargados'
$events = @(Get-ChildItem -LiteralPath $ShakemapDir -Directory | Where-Object {
    (Test-Path -LiteralPath (Join-Path $_.FullName 'mi.shp')) -and (Test-Path -LiteralPath (Join-Path $_.FullName 'info.json'))
})
if ($events.Count -eq 0) { throw "No hay sismos en $ShakemapDir. Ejecuta primero scripts\download_usgs_shakemaps.py." }
Write-Host "$($events.Count) sismos con mi.shp e info.json"

# Nombres de los campos de un .dbf (descriptores de 32 bytes desde el byte 32).
function Get-DbfFieldNames([string]$Path) {
    $bytes = [IO.File]::ReadAllBytes($Path)
    $names = @()
    for ($o = 32; $o + 32 -le $bytes.Length -and $bytes[$o] -ne 0x0D; $o += 32) {
        $names += [Text.Encoding]::ASCII.GetString($bytes, $o, 11).Trim([char]0).Trim().ToUpperInvariant()
    }
    return $names
}

# VRT que une todas las capas mi.shp; la columna source_event_id lleva el nombre
# de cada capa, que es el id del sismo en USGS. Los ShakeMap antiguos (ids
# usb.../usc...) llaman VALUE a la intensidad en vez de PARAMVALUE (mismos
# valores cada 0,2 de MMI): el VRT lo renombra para que la union tenga un solo campo.
$infoRows = New-Object System.Collections.Generic.List[string]
$legacyValue = 0
$xml = New-Object System.Text.StringBuilder
[void]$xml.AppendLine('<OGRVRTDataSource><OGRVRTUnionLayer name="mi">')
[void]$xml.AppendLine('<SourceLayerFieldName>source_event_id</SourceLayerFieldName>')
foreach ($e in $events) {
    if ($e.Name -notmatch '^[A-Za-z0-9_]+$') { throw "Id de sismo inesperado: $($e.Name)" }
    $info = Get-Content -LiteralPath (Join-Path $e.FullName 'info.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $version = ('{0} v{1}' -f $info.source, $info.version) -replace "[^A-Za-z0-9_ .\-]", ''
    $infoRows.Add("('$($e.Name)','$version')")
    $shp = [Security.SecurityElement]::Escape((Join-Path $e.FullName 'mi.shp'))
    $fields = Get-DbfFieldNames (Join-Path $e.FullName 'mi.dbf')
    if ($fields -contains 'PARAMVALUE') {
        $src = '<SrcLayer>mi</SrcLayer>'
    } elseif ($fields -contains 'VALUE') {
        $src = '<SrcLayer>mi</SrcLayer><Field name="PARAMVALUE" src="VALUE" type="Real"/>'
        $legacyValue++
    } else {
        throw "mi.dbf de $($e.Name) no tiene PARAMVALUE ni VALUE."
    }
    [void]$xml.AppendLine("<OGRVRTLayer name=`"$($e.Name)`"><SrcDataSource>$shp</SrcDataSource>$src</OGRVRTLayer>")
}
if ($legacyValue -gt 0) { Write-Host "$legacyValue capas antiguas con el campo VALUE (renombrado a PARAMVALUE)" }
[void]$xml.AppendLine('</OGRVRTUnionLayer></OGRVRTDataSource>')
$vrt = Join-Path ([IO.Path]::GetTempPath()) ("shakemaps_{0}.vrt" -f $PID)
[IO.File]::WriteAllText($vrt, $xml.ToString(), (New-Object Text.UTF8Encoding $false))

Write-Step 'Buscando QGIS (GDAL)'
if (-not $QgisRoot) { $QgisRoot = $env:QGIS_ROOT }
if (-not $QgisRoot) { $QgisRoot = Find-QgisRoot }
if (-not $QgisRoot) { throw 'No encontre QGIS. Indica la ruta con -QgisRoot.' }
Write-Host "QGIS: $QgisRoot"
# GDAL de QGIS con sus propios datos de PROJ (el proj.db de PostgreSQL es de otra version).
$env:PATH = "{0};{1}" -f (Join-Path $QgisRoot 'bin'), $env:PATH
$env:GDAL_DATA = Join-Path $QgisRoot 'share\gdal'
$env:PROJ_LIB = Join-Path $QgisRoot 'share\proj'
$env:PROJ_DATA = $env:PROJ_LIB
$ogr2ogr = Join-Path $QgisRoot 'bin\ogr2ogr.exe'

Write-Step 'Preparando conexion a PostgreSQL'
$envFile = Read-DotEnv (Join-Path $RepoRoot '.env')
$psql = Join-Path $PgBin 'psql.exe'
$pgIsReady = Join-Path $PgBin 'pg_isready.exe'
& $pgIsReady -h 127.0.0.1 -p $envFile['POSTGRES_PORT'] *> $null
if ($LASTEXITCODE -ne 0) { throw 'La base no esta activa. Ejecuta primero scripts\start_local_postgis.ps1.' }
$conn = @('-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', $envFile['POSTGRES_PORT'], '-U', $envFile['POSTGRES_USER'], '-d', $envFile['POSTGRES_DB'])

$previousPassword = $env:PGPASSWORD
try {
    $env:PGPASSWORD = $envFile['POSTGRES_PASSWORD']
    $env:PGCLIENTENCODING = 'UTF8'

    Write-Step "Creando esquema $Schema"
    & $psql @conn -q -c "SET client_min_messages TO warning; DROP SCHEMA IF EXISTS $Schema CASCADE; CREATE SCHEMA $Schema; CREATE TABLE $Schema.info (source_event_id text PRIMARY KEY, shakemap_version text NOT NULL);"
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear el esquema temporal.' }

    Write-Step "Importando $($events.Count) capas mi.shp -> $Schema.mi"
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $pgConn = "PG:host=127.0.0.1 port=$($envFile['POSTGRES_PORT']) dbname=$($envFile['POSTGRES_DB']) user=$($envFile['POSTGRES_USER'])"
    & $ogr2ogr --config PG_USE_COPY YES -f PostgreSQL $pgConn $vrt mi `
        -nln "$Schema.mi" -select 'PARAMVALUE,source_event_id' `
        -where 'PARAMVALUE >= 1' `
        -t_srs EPSG:4326 -nlt PROMOTE_TO_MULTI `
        -lco GEOMETRY_NAME=geom -lco FID=gid -lco SPATIAL_INDEX=NONE -lco LAUNDER=YES
    if ($LASTEXITCODE -ne 0) { throw "ogr2ogr fallo con codigo $LASTEXITCODE." }
    Write-Host ("Importado en {0:N0} s" -f $sw.Elapsed.TotalSeconds)

    Write-Step 'Guardando la version de cada ShakeMap'
    $sqlInfo = "INSERT INTO $Schema.info (source_event_id, shakemap_version) VALUES " + ($infoRows -join ',') + ';'
    $tmpSql = Join-Path ([IO.Path]::GetTempPath()) ("shakemaps_info_{0}.sql" -f $PID)
    [IO.File]::WriteAllText($tmpSql, $sqlInfo, (New-Object Text.UTF8Encoding $false))
    & $psql @conn -q -f $tmpSql
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo guardar shakemap_staging.info.' }

    Write-Step 'Pasando al modelo y calculando la poblacion expuesta (db\load_shakemaps.sql)'
    & $psql @conn -v "min_mmi=$MinMmi" -f $loadSql
    if ($LASTEXITCODE -ne 0) { throw 'Fallo db\load_shakemaps.sql; la transaccion fue revertida.' }
    Write-Host ("Listo en {0:N0} s" -f $sw.Elapsed.TotalSeconds) -ForegroundColor Green
} finally {
    $env:PGPASSWORD = $previousPassword
    Remove-Item -LiteralPath $vrt -ErrorAction SilentlyContinue
    if (Get-Variable tmpSql -ErrorAction SilentlyContinue) { Remove-Item -LiteralPath $tmpSql -ErrorAction SilentlyContinue }
}
