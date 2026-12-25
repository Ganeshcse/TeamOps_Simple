<#
  Deploys the TeamOpsSimple database (database, tables, types, stored procedures, triggers).
  Safe to re-run: every script is idempotent.

  Usage:  .\Deploy-Database.ps1                       # uses .\SQLEXPRESS
          .\Deploy-Database.ps1 -Server "(localdb)\MSSQLLocalDB"
  Alternatively open the scripts in SSMS and run them in the order listed below.
#>
param([string]$Server = ".\SQLEXPRESS")

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$order = @(
    "00_CreateDatabase.sql"
) + (Get-ChildItem "$root\Tables"           -Filter *.sql | Sort-Object Name | ForEach-Object { "Tables\$($_.Name)" }) `
  + (Get-ChildItem "$root\Types"            -Filter *.sql | Sort-Object Name | ForEach-Object { "Types\$($_.Name)" }) `
  + (Get-ChildItem "$root\StoredProcedures" -Filter *.sql | Sort-Object Name | ForEach-Object { "StoredProcedures\$($_.Name)" }) `
  + (Get-ChildItem "$root\Triggers"         -Filter *.sql | Sort-Object Name | ForEach-Object { "Triggers\$($_.Name)" })

foreach ($f in $order) {
    Write-Host "Running $f ..."
    # -b: stop on error, -C: trust server certificate (local dev), -E: Windows authentication
    sqlcmd -S $Server -E -C -b -i "$root\$f"
    if ($LASTEXITCODE -ne 0) { throw "Script failed: $f" }
}
Write-Host "TeamOpsSimple database deployed to $Server." -ForegroundColor Green
