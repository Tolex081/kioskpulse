# Downloads the official fnn v0.10.1 Windows release, checks its SHA-256 against the
# digest GitHub publishes for the asset, and unpacks it into node-data/bin/ (git-ignored).
#
# Usage (from the repo root):  powershell -ExecutionPolicy Bypass -File scripts/node-setup/download-fnn.ps1
$ErrorActionPreference = 'Stop'

$Version  = 'v0.10.1'
$Asset    = "fnn_$Version-x86_64-windows.tar.gz"
$Url      = "https://github.com/nervosnetwork/fiber/releases/download/$Version/$Asset"
# Digest from https://api.github.com/repos/nervosnetwork/fiber/releases/tags/v0.10.1
$Sha256   = 'd4830db4d73e398d20531a512590f1231c694e4d9d42e3fe882bfd0acb5241ac'

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$BinDir   = Join-Path $RepoRoot "node-data\bin\fnn-$Version"
$Archive  = Join-Path $RepoRoot "node-data\download\$Asset"

if (Test-Path (Join-Path $BinDir 'fnn.exe')) {
  Write-Host "fnn already present in $BinDir"
  exit 0
}

New-Item -ItemType Directory -Force (Split-Path $Archive) | Out-Null
New-Item -ItemType Directory -Force $BinDir | Out-Null

if (-not (Test-Path $Archive)) {
  Write-Host "Downloading $Url"
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -Uri $Url -OutFile $Archive -UseBasicParsing
}

$actual = (Get-FileHash -Algorithm SHA256 $Archive).Hash.ToLower()
if ($actual -ne $Sha256) {
  Remove-Item $Archive -Force
  throw "SHA-256 mismatch for $Asset (expected $Sha256, got $actual). Download removed."
}
Write-Host "SHA-256 OK ($actual)"

tar -xzf $Archive -C $BinDir
if ($LASTEXITCODE -ne 0) { throw "tar failed with exit code $LASTEXITCODE" }

$exe = Get-ChildItem -Path $BinDir -Recurse -Filter 'fnn.exe' | Select-Object -First 1
if (-not $exe) { throw "fnn.exe not found after extracting $Asset" }
if ($exe.DirectoryName -ne $BinDir) {
  Get-ChildItem $exe.DirectoryName | Move-Item -Destination $BinDir -Force
}
Write-Host "fnn installed at $(Join-Path $BinDir 'fnn.exe')"
