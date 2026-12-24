# Builds M Bots Mobile release APK cleanly on Windows using Android SDK + JDK 21.
# Defaults to arm64-v8a (physical Android phones, < 45 MB budget); pass `-Arch x86_64` for Windows Android Emulator.
param(
    [ValidateSet('arm64-v8a', 'x86_64')]
    [string]$Arch = 'arm64-v8a'
)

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
Write-Output "TARGET_ARCH=$Arch"

Push-Location (Join-Path $repoRoot 'mobile\android')
try {
    & .\gradlew.bat assembleRelease --no-daemon --max-workers=2 "-PreactNativeArchitectures=$Arch"
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
} finally {
    Pop-Location
}

$rawApk = Join-Path $repoRoot 'mobile\android\app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $rawApk)) {
    throw "Expected APK not found at $rawApk"
}

$outDir = Join-Path $repoRoot 'mobile\dist-apk'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$destApk = Join-Path $outDir "mbots-mobile-$Arch.apk"
Copy-Item -Force $rawApk $destApk

$item = Get-Item $destApk
$hash = (Get-FileHash $destApk -Algorithm SHA256).Hash
$mb = [math]::Round($item.Length / 1MB, 2)
Write-Output "APK_PATH=$($item.FullName)"
Write-Output "APK_BYTES=$($item.Length)"
Write-Output "APK_MB=$mb"
Write-Output "APK_SHA256=$hash"
