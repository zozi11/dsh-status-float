param(
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$pluginRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$tokenDir = Join-Path $env:USERPROFILE '.dsh\dsh-status-float'
$tokenPath = Join-Path $tokenDir 'npm-publish-token.dpapi'
$metaPath = Join-Path $tokenDir 'npm-publish-token.meta.json'

if (-not (Test-Path -LiteralPath $tokenPath)) {
  throw "Missing retained npm token. Create a granular read/write token with 2FA bypass in the npm web UI, then save it with Windows DPAPI at $tokenPath."
}

if (Test-Path -LiteralPath $metaPath) {
  $meta = Get-Content -LiteralPath $metaPath -Raw | ConvertFrom-Json
  if ($meta.expiresAt) {
    $expires = [DateTimeOffset]::Parse($meta.expiresAt)
    $daysLeft = [Math]::Floor(($expires - [DateTimeOffset]::Now).TotalDays)
    Write-Host "Retained npm token: account=$($meta.account), expires=$($meta.expiresAt) ($daysLeft days left)"
    if ($expires -lt [DateTimeOffset]::Now) {
      throw 'The retained npm token has expired. Create a new nine-day token in the npm web UI and store it again.'
    }
  }
}

$secure = ConvertTo-SecureString (Get-Content -LiteralPath $tokenPath -Raw)
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$npmRc = Join-Path $env:TEMP ("dsh-npm-publish-{0}.npmrc" -f [Guid]::NewGuid().ToString('N'))
$previousToken = $env:NODE_AUTH_TOKEN
$previousConfig = $env:NPM_CONFIG_USERCONFIG
try {
  $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  Set-Content -LiteralPath $npmRc -Encoding ASCII -Value @(
    'registry=https://registry.npmjs.org/'
    '//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}'
  )
  $env:NODE_AUTH_TOKEN = $plainToken
  $env:NPM_CONFIG_USERCONFIG = $npmRc

  $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
  $arguments = @('publish', $pluginRoot, '--registry=https://registry.npmjs.org/', '--access=public')
  if ($DryRun) { $arguments += '--dry-run' }
  # Windows PowerShell 5 treats native stderr as a terminating error when
  # ErrorActionPreference is Stop, while npm writes its notices to stderr.
  $previousErrorAction = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  & $npm @arguments 2>&1 | ForEach-Object { Write-Host $_ }
  $publishExit = $LASTEXITCODE
  $ErrorActionPreference = $previousErrorAction
  if ($publishExit -ne 0) { exit $publishExit }
}
finally {
  if ($null -eq $previousToken) { Remove-Item Env:NODE_AUTH_TOKEN -ErrorAction SilentlyContinue }
  else { $env:NODE_AUTH_TOKEN = $previousToken }
  if ($null -eq $previousConfig) { Remove-Item Env:NPM_CONFIG_USERCONFIG -ErrorAction SilentlyContinue }
  else { $env:NPM_CONFIG_USERCONFIG = $previousConfig }
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  Remove-Item -LiteralPath $npmRc -Force -ErrorAction SilentlyContinue
}
