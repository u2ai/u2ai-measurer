# The flag of the virtual file system: node:vfs of Node.js is experimental, and
# Node.js gives the module only with the flag. The scripts of the house turn it on, so
# the programs of Code Mode may use the VFS.
#
# The flag is unknown to the Node.js older than 26.4, and there it is a fatal error. So
# the version is asked first, and the flag is put only where it is known.
# The temp of the house: the RAM disk, when the machine has one. The disk of the
# system is not touched, so a run does not spoil the SSD.
if (Test-Path 'R:\Temp') { $env:TEMP = 'R:\Temp'; $env:TMP = 'R:\Temp' }
$ai = Join-Path $PSScriptRoot 'ai-measure.js'
$version = $null
try {
  $version = (& node -p "process.versions.node.split('.').slice(0,2).map(Number).join('.')" 2>$null)
} catch {
  $version = $null
}
$flag = ''
if ($version) {
  $parts = $version.Split('.')
  if ([int]$parts[0] -gt 26 -or ([int]$parts[0] -eq 26 -and [int]$parts[1] -ge 4)) {
    $flag = '--experimental-vfs'
  }
}
if ($flag) {
  $existing = $env:NODE_OPTIONS
  $env:NODE_OPTIONS = if ($existing) { "$existing $flag" } else { $flag }
}
try {
  if ($MyInvocation.ExpectingInput) { $input | & node $ai @args } else { & node $ai @args }
} catch {
  Write-Error $_
  exit 1
}
exit $LASTEXITCODE
