# One entry point after the documented one-time offline release preparation.
[CmdletBinding()]
param(
    [string]$Recording = "",
    [ValidateSet("0.5", "1", "2")][string]$Rate = "1",
    [string]$FrontendDirectory = "",
    [string]$BrowserPath = "",
    [switch]$Stop
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
if ($Stop) {
    $Runtime = Join-Path $Root "logs\offline"
    if (Test-Path $Runtime) { New-Item -ItemType File -Force -Path (Join-Path $Runtime "stop.request") | Out-Null }
    Write-Host "Requested a clean bench-session exit."
    return
}
$Python = Join-Path $Root "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $Python)) { throw "Backend virtual environment missing. Follow the Windows preparation steps in README." }
if (-not $BrowserPath) {
    $Candidates = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    )
    $BrowserPath = $Candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $BrowserPath -or -not (Test-Path $BrowserPath -PathType Leaf)) { throw "Install Edge/Chrome before going offline, or supply -BrowserPath." }
$LaunchArguments = @((Join-Path $PSScriptRoot "offline_launcher.py"), "--browser", $BrowserPath, "--rate", $Rate)
if ($Recording) { $LaunchArguments += @("--recording", $Recording) }
if ($FrontendDirectory) { $LaunchArguments += @("--frontend-dir", $FrontendDirectory) }
& $Python @LaunchArguments
if ($LASTEXITCODE -ne 0) { throw "Offline bench launch failed ($LASTEXITCODE). See logs/offline and the error above." }