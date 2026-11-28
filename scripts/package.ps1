<#
.SYNOPSIS
  Build dist/filetree-pro-<version>.zip, ready to attach to a GitHub release.

.DESCRIPTION
  Zips mods/filetree-pro as the release bundle. The zip holds the mod folder at its
  top level, so unzipping into ~/.config/herdr-app/mods/ puts it in the right place.

  The version comes from mod.json's "version", else the latest git tag, else
  "0.0.0-dev".

.EXAMPLE
  pwsh -File scripts/package.ps1
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$src  = Join-Path $root 'mods/filetree-pro'
$dist = Join-Path $root 'dist'
$name = 'filetree-pro'

if (-not (Test-Path (Join-Path $src 'main.js'))) { throw "No mod at $src" }

# Version: mod.json first, then the newest tag, then a dev placeholder.
$version = $null
$modJson = Join-Path $src 'mod.json'
if (Test-Path $modJson) {
  $parsed = Get-Content $modJson -Raw | ConvertFrom-Json
  if ($parsed.version) { $version = $parsed.version }
}
if (-not $version) {
  Push-Location $root
  try {
    $tag = git describe --tags --abbrev=0 2>$null
    if ($LASTEXITCODE -eq 0 -and $tag) { $version = $tag -replace '^v', '' }
  } finally { Pop-Location }
}
if (-not $version) { $version = '0.0.0-dev' }

New-Item -ItemType Directory -Force -Path $dist | Out-Null
$zip = Join-Path $dist "$name-$version.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }

# Stage so the zip's root is the mod folder, and so app-generated files stay out.
$stage = Join-Path ([System.IO.Path]::GetTempPath()) "ftpro-pkg-$(Get-Random)"
New-Item -ItemType Directory -Force -Path (Join-Path $stage $name) | Out-Null

Get-ChildItem $src -Force | Where-Object {
  $_.Name -notin @('gpui-kit.d.ts', 'jsconfig.json')
} | ForEach-Object {
  Copy-Item $_.FullName -Destination (Join-Path $stage $name) -Recurse -Force
}

Compress-Archive -Path (Join-Path $stage $name) -DestinationPath $zip -Force
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue

$size = [math]::Round((Get-Item $zip).Length / 1KB, 1)
Write-Host "packaged $zip ($size KB)"
Write-Host ''
Write-Host 'Attach it to a GitHub release tagged v' -NoNewline
Write-Host $version -NoNewline
Write-Host ', or install by unzipping into ~/.config/herdr-app/mods/.'
