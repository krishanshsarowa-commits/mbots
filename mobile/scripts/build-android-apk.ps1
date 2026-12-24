# Builds M Bots Mobile arm64-v8a release APK cleanly on Windows using Android SDK + JDK 21.
$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
if (-not $env:JAVA_HOME) {
    $jdk = (Get-ChildItem 'C:\Program Files\Microsoft\jdk-21*' -Directory -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
    if ($jdk) { $env:JAVA_HOME = $jdk }
}

Write-Output "ANDROID_HOME=$env:ANDROID_HOME"
Write-Output "JAVA_HOME=$env:JAVA_HOME"

Push-Location (Join-Path $repoRoot 'mobile\android')
try {
    & .\gradlew.bat assembleRelease --no-daemon
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
} finally {
    Pop-Location
}

$apkPath = Join-Path $repoRoot 'mobile\android\app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $apkPath)) {
    throw "Expected APK not found at $apkPath"
}
$item = Get-Item $apkPath
$hash = (Get-FileHash $apkPath -Algorithm SHA256).Hash
$mb = [math]::Round($item.Length / 1MB, 2)
Write-Output "APK_PATH=$($item.FullName)"
Write-Output "APK_BYTES=$($item.Length)"
Write-Output "APK_MB=$mb"
Write-Output "APK_SHA256=$hash"
