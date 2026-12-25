<#
.SYNOPSIS
    Publishes TeamOps (API + Angular UI) to IIS as ONE site and keeps it running, so it is always there when you open the browser.

.DESCRIPTION
    Run in an ELEVATED Windows PowerShell (Run as administrator). Safe to run again: running it again is how you deploy an update.

    What it does
      1. Checks IIS and the ASP.NET Core Module are installed.
      2. Builds the API (dotnet publish, Release) and the Angular app (production) and puts the UI into the API's wwwroot.
      3. Creates / updates the IIS application pool (no managed code, always running, never idles out) and the site.
      4. Gives the pool identity write access to the logs folder and EXECUTE rights on the TeamOpsSimple database.
      5. Stores the Azure DevOps URL, project and PAT as app pool environment variables
         (copied from your dotnet user-secrets, or asked for). The PAT is never written to the repository or printed.
      6. Starts the site, checks the API and the UI answer, and puts a TeamOps shortcut on your desktop.

    Update later:   .\deploy\Deploy-IIS.ps1
    Remove:         .\deploy\Deploy-IIS.ps1 -Uninstall      (files under the physical path and the database are kept)

.PARAMETER Port            Port of the site (default 8090). The script stops if something else uses it.
.PARAMETER PhysicalPath    Where the published site lives (default C:\inetpub\TeamOps). Logs are in its "logs" folder.
.PARAMETER SkipBuild       Re-use the last build output instead of building again.
.PARAMETER SkipAdoSettings Do not touch the Azure DevOps environment variables.
.PARAMETER BuildOnlyTo     Only build the package into this folder and exit (no IIS changes, no admin rights needed).
#>
[CmdletBinding()]
param(
    [string]$SiteName = 'TeamOps',
    [int]$Port = 8090,
    [string]$PhysicalPath = 'C:\inetpub\TeamOps',
    [string]$SqlInstance = '.\SQLEXPRESS',
    [string]$Database = 'TeamOpsSimple',
    [switch]$SkipBuild,
    [switch]$SkipAdoSettings,
    [switch]$NoShortcut,
    [switch]$Uninstall,
    [string]$BuildOnlyTo
)

$ErrorActionPreference = 'Stop'
$repo    = Split-Path -Parent $PSScriptRoot
$apiProj = Join-Path $repo 'src\TeamOps.Api\TeamOps.Api.csproj'
$uiDir   = Join-Path $repo 'src\team-ops-ui'
$pool    = $SiteName
$stage   = Join-Path $env:TEMP 'teamops-iis-package'

function Step([string]$m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Info([string]$m) { Write-Host "    $m" }
function Fail([string]$m) { Write-Host ''; Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }

# ------------------------------------------------------------------------------------------------ build
function Build-Package([string]$target) {
    if (Test-Path $target) { Remove-Item $target -Recurse -Force }

    Step 'Publishing the API (Release)'
    & dotnet publish $apiProj -c Release -o $target --nologo
    if ($LASTEXITCODE -ne 0) { Fail 'dotnet publish failed.' }

    Step 'Building the Angular app (production)'
    Push-Location $uiDir
    try {
        if (-not (Test-Path 'node_modules')) {
            & npm install
            if ($LASTEXITCODE -ne 0) { Fail 'npm install failed.' }
        }
        & npx ng build
        if ($LASTEXITCODE -ne 0) { Fail 'ng build failed.' }
    } finally { Pop-Location }

    $browser = Join-Path $uiDir 'dist\team-ops-ui\browser'
    if (-not (Test-Path (Join-Path $browser 'index.html'))) { Fail "Angular build output not found in $browser" }
    Copy-Item $browser (Join-Path $target 'wwwroot') -Recurse -Force
    Info "Package ready: $target"
}

if ($BuildOnlyTo) {
    Build-Package $BuildOnlyTo
    exit 0
}

# ------------------------------------------------------------------------------------------------ prerequisites
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Fail 'Run this script in an elevated PowerShell (right-click Windows PowerShell > Run as administrator).' }

Step 'Checking IIS'
if (-not (Get-Service W3SVC -ErrorAction SilentlyContinue)) {
    Fail "IIS is not installed. Turn it on in 'Windows Features' (Internet Information Services) and run again."
}
$aspModule = Join-Path $env:ProgramFiles 'IIS\Asp.Net Core Module\V2\aspnetcorev2.dll'
if (-not (Test-Path $aspModule)) {
    Fail "The ASP.NET Core Module is missing. Install the '.NET 11 Hosting Bundle' from https://dotnet.microsoft.com/download/dotnet (ASP.NET Core Runtime > Hosting Bundle), then run 'iisreset' and this script again."
}
if (-not (Get-Module -ListAvailable WebAdministration)) {
    Info 'Installing the IIS PowerShell management tools...'
    Enable-WindowsOptionalFeature -Online -FeatureName IIS-ManagementScriptingTools -All -NoRestart | Out-Null
}
Import-Module WebAdministration
Info 'IIS and the ASP.NET Core Module are available.'

# ------------------------------------------------------------------------------------------------ uninstall
if ($Uninstall) {
    Step "Removing site '$SiteName' and pool '$pool'"
    if (Get-Website -Name $SiteName -ErrorAction SilentlyContinue) { Remove-Website -Name $SiteName }
    if (Test-Path "IIS:\AppPools\$pool") { Remove-WebAppPool -Name $pool }
    Info "Removed. Files in $PhysicalPath and the database were left untouched."
    exit 0
}

# ------------------------------------------------------------------------------------------------ port check
$existingSite = Get-Website -Name $SiteName -ErrorAction SilentlyContinue
$otherUse = Get-WebBinding -Port $Port -ErrorAction SilentlyContinue | Where-Object { $_.ItemXPath -notmatch [regex]::Escape("@name='$SiteName'") }
if ($otherUse) { Fail "Port $Port is already used by another IIS site. Run again with -Port <free port>." }
if (-not $existingSite -and (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) {
    Fail "Port $Port is already in use by another program. Run again with -Port <free port>."
}

# ------------------------------------------------------------------------------------------------ build
if (-not $SkipBuild) { Build-Package $stage }
elseif (-not (Test-Path (Join-Path $stage 'TeamOps.Api.dll'))) { Fail "No earlier build found in $stage. Run without -SkipBuild." }

# ------------------------------------------------------------------------------------------------ app pool
Step "Preparing application pool '$pool'"
if (-not (Test-Path "IIS:\AppPools\$pool")) { New-WebAppPool -Name $pool | Out-Null }
Set-ItemProperty "IIS:\AppPools\$pool" -Name managedRuntimeVersion -Value ''                  # No managed code (ASP.NET Core)
Set-ItemProperty "IIS:\AppPools\$pool" -Name processModel.identityType -Value 'ApplicationPoolIdentity'
Set-ItemProperty "IIS:\AppPools\$pool" -Name processModel.idleTimeout -Value ([TimeSpan]::Zero)   # never sleep
Set-ItemProperty "IIS:\AppPools\$pool" -Name recycling.periodicRestart.time -Value ([TimeSpan]::Zero)
Set-ItemProperty "IIS:\AppPools\$pool" -Name startMode -Value 'AlwaysRunning'
Set-ItemProperty "IIS:\AppPools\$pool" -Name autoStart -Value $true
Info 'No managed code, identity ApplicationPoolIdentity, always running, no idle time-out.'

# ------------------------------------------------------------------------------------------------ files
Step "Copying the site to $PhysicalPath"
if ((Get-WebAppPoolState -Name $pool).Value -ne 'Stopped') {
    Stop-WebAppPool -Name $pool
    for ($i = 0; $i -lt 30 -and (Get-WebAppPoolState -Name $pool).Value -ne 'Stopped'; $i++) { Start-Sleep -Seconds 1 }
}
New-Item -ItemType Directory -Force -Path $PhysicalPath | Out-Null
robocopy $stage $PhysicalPath /MIR /XD logs /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Fail "Copying the files failed (robocopy exit code $LASTEXITCODE)." }
$LASTEXITCODE = 0

$logs = Join-Path $PhysicalPath 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$identity = "IIS AppPool\$pool"
& icacls $PhysicalPath /grant "${identity}:(OI)(CI)RX" /T /Q | Out-Null
& icacls $logs /grant "${identity}:(OI)(CI)M" /Q | Out-Null
Info "The pool identity can read the site and write to $logs"

# ------------------------------------------------------------------------------------------------ site
Step "Preparing site '$SiteName' on http://localhost:$Port/"
if (-not $existingSite) {
    New-Website -Name $SiteName -Port $Port -PhysicalPath $PhysicalPath -ApplicationPool $pool | Out-Null
} else {
    Set-ItemProperty "IIS:\Sites\$SiteName" -Name physicalPath -Value $PhysicalPath
    Set-ItemProperty "IIS:\Sites\$SiteName" -Name applicationPool -Value $pool
    if (-not (Get-WebBinding -Name $SiteName -Port $Port -ErrorAction SilentlyContinue)) {
        New-WebBinding -Name $SiteName -Protocol http -Port $Port -IPAddress '*'
    }
}
Set-ItemProperty "IIS:\Sites\$SiteName" -Name applicationDefaults.preloadEnabled -Value $true

# ------------------------------------------------------------------------------------------------ Azure DevOps settings (pool environment variables)
function Set-PoolEnv([string]$name, [string]$value) {
    $filter = "system.applicationHost/applicationPools/add[@name='$pool']/environmentVariables"
    try { Remove-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter $filter -Name '.' -AtElement @{ name = $name } -ErrorAction Stop } catch { }
    Add-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter $filter -Name '.' -Value @{ name = $name; value = $value }
}

if (-not $SkipAdoSettings) {
    Step 'Azure DevOps settings'
    $secrets = @{}
    foreach ($line in (& dotnet user-secrets list --project $apiProj 2>$null)) {
        if ($line -match '^\s*([^=]+?)\s*=\s*(.*)$') { $secrets[$Matches[1]] = $Matches[2] }
    }
    $url  = $secrets['Ado:OrganizationUrl']
    $proj = $secrets['Ado:Project']
    $pat  = $secrets['Ado:Pat']
    if ($url -and $proj -and $pat) {
        Info 'Using the values from your dotnet user-secrets.'
    } else {
        Info 'No complete set in user-secrets. Press Enter to keep a value that is already stored for the site.'
        $url  = Read-Host 'Organization URL (e.g. https://dev.azure.com/your-org)'
        $proj = Read-Host 'Project name'
        $sec  = Read-Host 'Personal access token' -AsSecureString
        $pat  = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    }
    if ($url)  { Set-PoolEnv 'Ado__OrganizationUrl' $url }
    if ($proj) { Set-PoolEnv 'Ado__Project' $proj }
    if ($pat)  { Set-PoolEnv 'Ado__Pat' $pat; Info 'PAT stored in the application pool settings (not shown).' }
    if (-not ($url -or $proj -or $pat)) { Info 'Nothing entered: existing values (if any) are unchanged.' }
}

# ------------------------------------------------------------------------------------------------ database access for the pool identity
Step "Database access for [$identity] on $SqlInstance"
$loginSql = "IF SUSER_ID(N'$identity') IS NULL CREATE LOGIN [$identity] FROM WINDOWS WITH DEFAULT_DATABASE=[$Database];"
$userSql = @"
IF USER_ID(N'$identity') IS NULL CREATE USER [$identity] FOR LOGIN [$identity];
GRANT EXECUTE ON SCHEMA::dbo TO [$identity];
DECLARE @s nvarchar(max) = N'';
SELECT @s += N'GRANT EXECUTE ON TYPE::[dbo].' + QUOTENAME(name) + N' TO [$identity];' FROM sys.table_types WHERE schema_id = SCHEMA_ID('dbo');
EXEC (@s);
"@
& sqlcmd -S $SqlInstance -E -b -Q $loginSql
if ($LASTEXITCODE -ne 0) { Fail "Could not create the SQL login. Make sure you are sysadmin on $SqlInstance and the database exists (database\Deploy-Database.ps1)." }
& sqlcmd -S $SqlInstance -d $Database -E -b -Q $userSql
if ($LASTEXITCODE -ne 0) { Fail "Could not grant database permissions in $Database." }
Info 'The pool identity may run the stored procedures (EXECUTE on schema dbo and its table types).'

# ------------------------------------------------------------------------------------------------ start and check
Step 'Starting'
Start-WebAppPool -Name $pool
Start-Website -Name $SiteName
$base = "http://localhost:$Port"
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
    try {
        $r = Invoke-WebRequest "$base/api/settings" -UseBasicParsing -TimeoutSec 60
        $ok = ($r.StatusCode -eq 200)
    } catch { Start-Sleep -Seconds 2 }
}
if (-not $ok) { Fail "The site did not answer on $base. Look at $logs and Event Viewer > Windows Logs > Application." }
Info 'API answers.'

try { Invoke-WebRequest "$base/api/teams" -UseBasicParsing -TimeoutSec 60 | Out-Null; Info 'Database reachable (teams).' }
catch { Write-Host "    WARNING: the API could not read the database: $($_.Exception.Message). See $logs." -ForegroundColor Yellow }
try { Invoke-WebRequest "$base/api/monitored" -UseBasicParsing -TimeoutSec 90 | Out-Null; Info 'Table-valued parameters work (monitored items).' }
catch { Write-Host "    WARNING: /api/monitored failed: $($_.Exception.Message). See $logs." -ForegroundColor Yellow }
try {
    $page = Invoke-WebRequest "$base/plan" -UseBasicParsing -TimeoutSec 30
    if ($page.Content -match '<app-root') { Info 'The Angular app is served (deep links work).' } else { Write-Host '    WARNING: the UI page did not look like the Angular app.' -ForegroundColor Yellow }
} catch { Write-Host "    WARNING: the UI did not load: $($_.Exception.Message)" -ForegroundColor Yellow }

# ------------------------------------------------------------------------------------------------ shortcut
if (-not $NoShortcut) {
    $desktop = [Environment]::GetFolderPath('Desktop')
    Set-Content -Path (Join-Path $desktop 'TeamOps.url') -Value "[InternetShortcut]`r`nURL=$base/`r`n" -Encoding ASCII
    Info "Desktop shortcut created: $(Join-Path $desktop 'TeamOps.url')"
}

Write-Host ''
Write-Host "TeamOps is running at $base/" -ForegroundColor Green
Write-Host "Logs: $logs   (also viewable in the app, Logs page)"
Write-Host 'To deploy a change later, run this script again.'
