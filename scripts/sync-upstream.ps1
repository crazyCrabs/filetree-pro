<#
.SYNOPSIS
  Show what upstream filetree changed since the commit this fork is based on.

.DESCRIPTION
  Compares cybertron288/herdr-mods' filetree/mods/filetree against
  mods/filetree-pro, and reports:

    - the upstream commits since the recorded base
    - which files differ (main.js and mod.json are the ones needing a merge)
    - which files are ours alone

  Nothing is modified. Read the output, then merge by hand (see UPSTREAM.md).

  Two ways to reach upstream, tried in order:

    1. git clone (fast, keeps full history)
    2. the GitHub API tarball (used when github.com:443 is blocked but
       api.github.com works — some networks allow one and not the other)

.PARAMETER Base
  The upstream commit this fork is based on. Default: read from mod.json's
  forked_from.commit, else a known-good fallback.

.PARAMETER Keep
  Leave the downloaded copy in the temp folder for inspection and print its path.

.EXAMPLE
  pwsh -File scripts/sync-upstream.ps1
#>
[CmdletBinding()]
param(
  [string]$Base,
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'

$root    = Split-Path -Parent $PSScriptRoot
$ours    = Join-Path $root 'mods/filetree-pro'
$owner   = 'cybertron288'
$repo    = 'herdr-mods'
$subPath = 'filetree/mods/filetree'

# The base commit: the parameter, else mod.json, else the known fork point.
if (-not $Base) {
  $modJson = Join-Path $ours 'mod.json'
  if (Test-Path $modJson) {
    $parsed = Get-Content $modJson -Raw | ConvertFrom-Json
    if ($parsed.forked_from -and $parsed.forked_from.commit) { $Base = $parsed.forked_from.commit }
  }
}
if (-not $Base) { $Base = '34e7c3348e954fd0a1147b846898db8c3e37e526' }

$work = Join-Path ([System.IO.Path]::GetTempPath()) "filetree-pro-upstream-$(Get-Random)"
New-Item -ItemType Directory -Force -Path $work | Out-Null

$skip = @('gpui-kit.d.ts', 'jsconfig.json')
$upstreamDir = $null
$headSha = $null
$log = @()

function Remove-Work {
  if (-not $Keep) { Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue }
  else { Write-Host "copy kept at $work" }
}

try {
  # ── 1. git clone ────────────────────────────────────────────────────────────
  # git writes progress to stderr; in PowerShell 5.1, 2>&1 turns that into
  # ErrorRecord objects that a 'Stop' preference kills, so stderr goes to $null.
  $ErrorActionPreference = 'Continue'
  Write-Host "trying git clone from github.com/$owner/$repo ..."
  git clone --filter=blob:none --no-checkout "https://github.com/$owner/$repo.git" $work 2>$null | Out-Null
  $cloned = ($LASTEXITCODE -eq 0)
  $ErrorActionPreference = 'Stop'

  if ($cloned) {
    Push-Location $work
    try {
      $ErrorActionPreference = 'Continue'
      git sparse-checkout init --cone 2>$null | Out-Null
      git sparse-checkout set 'filetree' 2>$null | Out-Null
      git checkout 2>$null | Out-Null
      $headSha = (git rev-parse HEAD 2>$null)
      $log = @(git log --oneline "$Base..HEAD" -- $subPath 2>$null)
      $ErrorActionPreference = 'Stop'
    }
    finally { Pop-Location }

    $upstreamDir = Join-Path $work $subPath
  }

  # ── 2. GitHub API fallback ──────────────────────────────────────────────────
  if (-not $cloned -or -not (Test-Path $upstreamDir)) {
    Write-Host 'git clone failed; falling back to the GitHub API ...' -ForegroundColor Yellow

    $ErrorActionPreference = 'Continue'
    try {
      # Current head, for the record.
      $head = Invoke-RestMethod -Uri "https://api.github.com/repos/$owner/$repo/commits?per_page=1" `
        -Headers @{ 'User-Agent' = 'filetree-pro' } -TimeoutSec 60
      $headSha = $head[0].sha

      # Commits touching the mod, newest first, until the base shows up.
      $commits = Invoke-RestMethod `
        -Uri "https://api.github.com/repos/$owner/$repo/commits?path=$subPath&per_page=100" `
        -Headers @{ 'User-Agent' = 'filetree-pro' } -TimeoutSec 60
      $log = @()
      foreach ($c in $commits) {
        if ($c.sha -eq $Base) { break }
        $log += ("{0} {1}" -f $c.sha.Substring(0, 7), ($c.commit.message -split "`n")[0])
      }

      # The tree at head, as a tarball.
      $tar = Join-Path $work 'upstream.tar.gz'
      Invoke-WebRequest -Uri "https://api.github.com/repos/$owner/$repo/tarball/main" `
        -Headers @{ 'User-Agent' = 'filetree-pro' } -OutFile $tar -TimeoutSec 180
      tar -xzf $tar -C $work
      $top = Get-ChildItem $work -Directory | Where-Object { $_.Name -like "$owner-$repo-*" } | Select-Object -First 1
      if (-not $top) { throw 'tarball had no top folder' }
      $upstreamDir = Join-Path $top.FullName ($subPath -replace '/', [IO.Path]::DirectorySeparatorChar)
      if (-not (Test-Path $upstreamDir)) { throw "upstream path $subPath not found in the tarball" }
    }
    finally { $ErrorActionPreference = 'Stop' }
  }

  # ── the report ──────────────────────────────────────────────────────────────
  Write-Host ''
  Write-Host "base commit: $Base"
  if ($headSha) { Write-Host "upstream head: $headSha" }
  Write-Host ('-' * 70)

  if ($log.Count -gt 0) {
    Write-Host 'Upstream commits since the base:' -ForegroundColor Cyan
    $log | ForEach-Object { Write-Host "  $_" }
  } else {
    Write-Host 'No upstream commits since the base.' -ForegroundColor Green
  }

  Write-Host ''
  Write-Host ('-' * 70)

  $upFiles  = Get-ChildItem $upstreamDir -File -Force | Where-Object { $_.Name -notin $skip }
  $changed  = @()
  $same     = @()

  foreach ($f in $upFiles) {
    $mine = Join-Path $ours $f.Name
    if (-not (Test-Path $mine)) { $changed += $f.Name; continue }
    if ((Get-FileHash $f.FullName).Hash -ne (Get-FileHash $mine).Hash) { $changed += $f.Name }
    else { $same += $f.Name }
  }

  $myNames = (Get-ChildItem $ours -File -Force).Name | Where-Object { $_ -notin $skip }
  $onlyOurs = @($myNames | Where-Object { $_ -notin $upFiles.Name })

  if ($changed.Count -gt 0) {
    Write-Host 'Upstream changed these (merge by hand):' -ForegroundColor Yellow
    $changed | ForEach-Object { Write-Host "  $_" }
  } else {
    Write-Host 'Upstream is byte-identical to ours.' -ForegroundColor Green
  }

  if ($onlyOurs.Count -gt 0) {
    Write-Host ''
    Write-Host 'Only in ours (ours to keep):' -ForegroundColor DarkGray
    $onlyOurs | ForEach-Object { Write-Host "  $_" }
  }

  Write-Host ''
  Write-Host "$($same.Count) file(s) identical, $($changed.Count) differ."

  if ($changed -contains 'main.js') {
    Write-Host ''
    Write-Host 'main.js differs - merge it (see UPSTREAM.md), then set' -ForegroundColor Yellow
    Write-Host "forked_from.commit in mod.json to $headSha."
  }
}
finally {
  Remove-Work
}
