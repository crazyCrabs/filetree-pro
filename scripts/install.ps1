<#
.SYNOPSIS
  Copy mods/filetree-pro into the Herdr app home and check it.

.DESCRIPTION
  The repo is the source of truth; this copies the mod folder into
  $env:HERDR_APP_HOME (else ~/.config/herdr-app/mods) and runs `herdr-app check`.
  Herdr hot-reloads the mod on the file change, so no restart is needed.

  Files Herdr writes into a mod folder (gpui-kit.d.ts, jsconfig.json) are left
  alone: they belong to the app, not to us.

.PARAMETER Force
  Replace an installed copy that isn't ours (no "title": "filetree-pro").
  Without it, an unrelated folder of the same name is left untouched.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install.ps1
#>
[CmdletBinding()]
param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$src  = Join-Path $root 'mods/filetree-pro'
$name = 'filetree-pro'

if (-not (Test-Path (Join-Path $src 'main.js'))) {
  throw "No mod at $src"
}

# herdr.dev/mods skips a repo whose RECIPE.md reaches 64 KB (ADR 0087). This script is the
# one command every change runs, so the limit is checked here rather than remembered.
$recipe = Join-Path $root 'RECIPE.md'
if (-not (Test-Path $recipe)) {
  throw "No RECIPE.md at $recipe; herdr.dev/mods reads that file."
}
$recipeSize = (Get-Item $recipe).Length
$recipeLimit = 64000
if ($recipeSize -ge $recipeLimit) {
  throw "RECIPE.md is $recipeSize bytes; herdr.dev/mods skips a recipe at 64 KB ($recipeLimit bytes here). Move long traps to docs/GOTCHAS.md."
}

$appHome = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME '.config/herdr-app' }
if (-not (Test-Path $appHome)) {
  throw "No Herdr app home at $appHome. Start the app once, or set HERDR_APP_HOME."
}

$dest = Join-Path $appHome "mods/$name"

# Only ever replace our own folder: mod.json has to name this mod.
if (Test-Path $dest) {
  $modJson = Join-Path $dest 'mod.json'
  $ours = (Test-Path $modJson) -and ((Get-Content $modJson -Raw) -match '"title"\s*:\s*"filetree-pro"')
  if (-not $ours -and -not $Force) {
    throw "$dest exists and isn't filetree-pro's. Re-run with -Force to replace it."
  }
}

New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null

# Copy to a staging folder first, then write the files in place.
#
# Two failures shaped this. Copying straight into the live folder risks Herdr loading a
# half-copied mod. But *moving the folder aside* is worse: the running app holds a handle on
# it, so `Move-Item $dest` throws `being used by another process` and the install fails
# outright — measured. And deleting `$dest` first leaves a gap where Herdr reports
# `no main.js in <dest>` and parks the panel on that error until the next reload.
#
# So: build and validate the stage, then copy its files over the existing ones, `main.js`
# **last**. Nothing is ever absent, and a failure before `main.js` leaves the old, working
# copy in place.
$stage = Join-Path $appHome "mods/.$name-install"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

Get-ChildItem $src -Force | Where-Object {
  $_.Name -notin @('gpui-kit.d.ts', 'jsconfig.json')
} | ForEach-Object {
  Copy-Item $_.FullName -Destination $stage -Recurse -Force
}

# A half-written stage is worse than no install: prove it is loadable before it is used.
if (-not (Test-Path (Join-Path $stage 'main.js'))) {
  Remove-Item -Recurse -Force $stage
  throw "The staged copy has no main.js; the installed copy was left alone."
}

New-Item -ItemType Directory -Force -Path $dest | Out-Null

# Everything but main.js first, then main.js, so the entry point is the last thing to change.
Get-ChildItem $stage -Force | Where-Object { $_.Name -ne 'main.js' } | ForEach-Object {
  Copy-Item $_.FullName -Destination $dest -Recurse -Force
}
Copy-Item (Join-Path $stage 'main.js') -Destination (Join-Path $dest 'main.js') -Force
Remove-Item -Recurse -Force $stage

Write-Host "installed -> $dest"

$check = Get-Command herdr-app -ErrorAction SilentlyContinue
if (-not $check) {
  Write-Warning 'herdr-app not on PATH; skipping the check.'
  exit 0
}

# A mod check writes WARN lines to stderr. Under ErrorActionPreference = 'Stop'
# PowerShell turns native stderr into a terminating error, so relax it for this
# call and read the real exit code instead.
$ErrorActionPreference = 'Continue'
& herdr-app check $dest 2>&1 | ForEach-Object { Write-Host $_ }
$code = $LASTEXITCODE
$ErrorActionPreference = 'Stop'

if ($code -ne 0) {
  throw "herdr-app check failed for $dest (exit $code)"
}

Write-Host @"

Next: put it in a layout block, or open it beside a terminal.

  { "id": "files", "type": "block", "content": { "mod": "filetree-pro" } }

  herdr-app do pane.split --direction right --mod filetree-pro

Icons come from the file-icons mod; install it too if you haven't:
  https://github.com/cybertron288/herdr-mods  (filetree/mods/file-icons)
"@
