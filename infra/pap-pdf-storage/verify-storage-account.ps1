<#
.SYNOPSIS
  Verify that a storage account is suitable for the PAP signed-PDF archive and (optionally) apply the
  lifecycle policy. Read-only unless -Apply is given. Origin: technical spike O-4, check (5).

.DESCRIPTION
  Verifies against the REAL account (the Azurite emulator cannot do this):
    - kind = StorageV2 and hierarchical namespace disabled (blob index tags + lifecycle need this)
    - blob soft delete and container soft delete DISABLED
    - blob versioning DISABLED
    - public blob access disabled, minimum TLS 1.2
    - the lifecycle policy (tiered retention rule + orphan "pending" rule) is accepted by the service
    - the account default access tier is Hot (informational: a warning, not a failed check). The cost reasoning
      for the Cold tier assumes new PDFs land on Hot.

  -Apply REPLACES the account's whole lifecycle management policy (Azure has one policy per account).
  If the account already has rules other than the two PAP rules, -Apply refuses unless -Force is given.
  Container name and blob prefix in the template (pap-pdfs / pap/) must match the application.

  -ColdDays and -DeleteDays are the only place the retention periods are set; the application has no
  retention setting. -ColdDays is the number of days after creation when a PDF moves to the Cold tier;
  -DeleteDays is the number of days after creation when it is deleted. ColdDays must be less than DeleteDays.
  A policy change can take up to 24 h to take effect.

.EXAMPLE
  ./verify-storage-account.ps1 -ResourceGroup rg-agforms -AccountName stagforms
  ./verify-storage-account.ps1 -ResourceGroup rg-agforms -AccountName stagforms -ColdDays 90 -DeleteDays 730 -Apply
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string] $ResourceGroup,
  [Parameter(Mandatory)] [string] $AccountName,
  [ValidateRange(1, 3650)] [int] $ColdDays = 90,
  [ValidateRange(2, 3650)] [int] $DeleteDays = 730,
  [switch] $Apply,
  [switch] $Force
)
$ErrorActionPreference = 'Stop'
$PapRuleNames = @('pap-pdf-retention', 'pap-pdf-orphan-pending')

if ($ColdDays -ge $DeleteDays) {
  Write-Host "ColdDays ($ColdDays) must be less than DeleteDays ($DeleteDays)." -ForegroundColor Red
  exit 1
}

$acct = az storage account show -g $ResourceGroup -n $AccountName -o json | ConvertFrom-Json
$blob = az storage account blob-service-properties show -g $ResourceGroup --account-name $AccountName -o json | ConvertFrom-Json

$checks = @(
  [pscustomobject]@{ Check = 'Account kind is StorageV2';        Pass = ($acct.kind -eq 'StorageV2');                          Actual = $acct.kind }
  [pscustomobject]@{ Check = 'Hierarchical namespace disabled';  Pass = (-not $acct.isHnsEnabled);                             Actual = $acct.isHnsEnabled }
  [pscustomobject]@{ Check = 'Blob soft delete disabled';        Pass = (-not $blob.deleteRetentionPolicy.enabled);            Actual = "enabled=$($blob.deleteRetentionPolicy.enabled) days=$($blob.deleteRetentionPolicy.days)" }
  [pscustomobject]@{ Check = 'Container soft delete disabled';   Pass = (-not $blob.containerDeleteRetentionPolicy.enabled);  Actual = "enabled=$($blob.containerDeleteRetentionPolicy.enabled) days=$($blob.containerDeleteRetentionPolicy.days)" }
  [pscustomobject]@{ Check = 'Blob versioning disabled';         Pass = (-not $blob.isVersioningEnabled);                      Actual = $blob.isVersioningEnabled }
  [pscustomobject]@{ Check = 'Public blob access disabled';      Pass = (-not $acct.allowBlobPublicAccess);                    Actual = $acct.allowBlobPublicAccess }
  [pscustomobject]@{ Check = 'TLS 1.2 or higher';                Pass = ($acct.minimumTlsVersion -in 'TLS1_2', 'TLS1_3');      Actual = $acct.minimumTlsVersion }
)
$checks | Format-Table -AutoSize
$failed = @($checks | Where-Object { -not $_.Pass }).Count

# The Cold-tier cost reasoning assumes the account default access tier is Hot.
if ($acct.accessTier -ne 'Hot') {
  Write-Host "WARNING: account default access tier is '$($acct.accessTier)', expected 'Hot'. New PDFs would not start on the Hot tier." -ForegroundColor Yellow
} else {
  Write-Host "Account default access tier: $($acct.accessTier)" -ForegroundColor Green
}

# Policy: substitute the two day parameters, then validate it is well-formed JSON.
$tpl = Get-Content (Join-Path $PSScriptRoot 'lifecycle-policy.template.json') -Raw
$json = $tpl.Replace('__COLD_DAYS__', "$ColdDays").Replace('__DELETE_DAYS__', "$DeleteDays")
$null = $json | ConvertFrom-Json

if ($Apply) {
  if ($failed -gt 0) {
    Write-Host "Refusing to apply: $failed prerequisite(s) failed (see table)." -ForegroundColor Red
    exit 1
  }
  # One policy per account: do not silently wipe rules that belong to something else.
  # 'show' fails with ManagementPolicyNotFound when no policy exists yet. That is expected, so
  # relax $ErrorActionPreference for this call only (Windows PowerShell 5.1 turns native stderr into a terminating error).
  $ErrorActionPreference = 'Continue'
  $existingJson = az storage account management-policy show -g $ResourceGroup --account-name $AccountName -o json 2>$null
  $showExit = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($showExit -eq 0 -and $existingJson) {
    $others = @(($existingJson | ConvertFrom-Json).policy.rules | Where-Object { $PapRuleNames -notcontains $_.name })
    if ($others.Count -gt 0 -and -not $Force) {
      Write-Host "Account already has $($others.Count) other lifecycle rule(s): $($others.name -join ', '). Merge them into the template or pass -Force to replace them." -ForegroundColor Red
      exit 1
    }
  }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) "pap-lifecycle-$([guid]::NewGuid()).json"
  [IO.File]::WriteAllText($tmp, $json, (New-Object Text.UTF8Encoding $false))
  try {
    az storage account management-policy create -g $ResourceGroup --account-name $AccountName --policy "@$tmp" -o none
    if ($LASTEXITCODE -ne 0) { throw 'az management-policy create failed' }
    Write-Host "Lifecycle policy applied (Cold after $ColdDays days, delete after $DeleteDays days). It can take up to 24 h to take effect." -ForegroundColor Green
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
} else {
  Write-Host 'Policy JSON is well-formed (not applied; re-run with -Apply).' -ForegroundColor Yellow
}

if ($failed -gt 0) {
  Write-Host 'One or more prerequisites FAILED - see table.' -ForegroundColor Red
  exit 1
}
Write-Host 'All storage prerequisites passed.' -ForegroundColor Green
