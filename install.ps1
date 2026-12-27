# Installs Holon on Windows (experimental), https://github.com/adam2go/holon
#
#   irm https://raw.githubusercontent.com/adam2go/holon/main/install.ps1 | iex
#
# Installs uv with its official installer if it is missing, then the `holon` command in an environment of its own.
# Run it again to update. To undo: uv tool uninstall holon-os
$ErrorActionPreference = 'Stop'
$source = if ($env:HOLON_SOURCE) { $env:HOLON_SOURCE } else { 'holon-os @ https://github.com/adam2go/holon/archive/refs/heads/main.tar.gz' }

function Find-Uv {
  $c = Get-Command uv -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $p = Join-Path $HOME '.local\bin\uv.exe'
  if (Test-Path $p) { return $p }
}

$uv = Find-Uv
if (-not $uv) {
  Write-Host 'Installing uv, which runs Holon: https://astral.sh/uv/install.ps1'
  powershell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://astral.sh/uv/install.ps1 | iex'
  $uv = Find-Uv
  if (-not $uv) { throw 'uv was installed, but this script cannot find it. Open a new terminal and run this again.' }
}

Write-Host 'Installing Holon'
& $uv tool install --quiet --force --reinstall --python '>=3.10' $source
if ($LASTEXITCODE) { throw 'Holon could not be installed.' }
$bin = & $uv tool dir --bin
Write-Host "Installed $(& (Join-Path $bin 'holon.exe') --version)"
Write-Host ''
Write-Host 'Next: open a new terminal, go to a project folder and run  holon'
Write-Host 'If the command is not found, run:  uv tool update-shell'
