<#
  Windows only. Fixes `ninja: error: manifest 'build.ninja' still dirty after 100 tries` /
  `ninja: error: Stat(...)` when building the Android app.

  Why: React Native's CMake output paths exceed Windows' 260-character limit, and the ninja 1.10.2 that
  ships in the Android SDK's CMake is not long-path aware (ninja >= 1.12 is). Enabling LongPathsEnabled
  in the registry is not enough on its own.

  What this does (nothing in your Android SDK is modified):
    1. Downloads the official ninja release and verifies its pinned SHA-256 (aborts on mismatch).
    2. Copies the SDK's CMake to  %USERPROFILE%\nh-build-tools\cmake-<version>  and replaces ninja.exe
       in the COPY only.
    3. Writes `cmake.dir` into apps/mobile/android/local.properties (gitignored) so Gradle uses the copy.

  Run from apps/mobile after `expo prebuild`:   powershell -ExecutionPolicy Bypass -File scripts\setup-windows-native-build.ps1
  Also use `nodeLinker: hoisted` in pnpm-workspace.yaml (already set) to keep node_modules paths short.
#>
param(
  [string]$CMakeVersion = "3.22.1",
  [string]$NinjaVersion = "1.12.1",
  # SHA-256 of https://github.com/ninja-build/ninja/releases/download/v1.12.1/ninja-win.zip
  [string]$NinjaZipSha256 = "F550FEC705B6D6FF58F2DB3C374C2277A37691678D6ABA463ADCBB129108467A"
)
$ErrorActionPreference = "Stop"

$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = $env:ANDROID_SDK_ROOT }
if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$srcCmake = Join-Path $sdk "cmake\$CMakeVersion"
if (-not (Test-Path "$srcCmake\bin\cmake.exe")) {
  throw "CMake $CMakeVersion not found in the Android SDK ($srcCmake). Run a Gradle build once (it installs it) or install it from SDK Manager."
}

$tools = Join-Path $env:USERPROFILE "nh-build-tools"
$dl = Join-Path $tools "ninja-dl"
New-Item -ItemType Directory -Force $dl | Out-Null

$zip = Join-Path $dl "ninja-win-$NinjaVersion.zip"
if (-not (Test-Path $zip)) {
  Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/ninja-build/ninja/releases/download/v$NinjaVersion/ninja-win.zip" -OutFile $zip
}
$actual = (Get-FileHash $zip -Algorithm SHA256).Hash
if ($actual -ne $NinjaZipSha256) { Remove-Item -Force $zip; throw "ninja zip hash mismatch ($actual). Refusing to use it." }

Expand-Archive -Force $zip -DestinationPath $dl
$ninja = Join-Path $dl "ninja.exe"

$dstCmake = Join-Path $tools "cmake-$CMakeVersion"
if (Test-Path $dstCmake) { Remove-Item -Recurse -Force $dstCmake }
Copy-Item -Recurse $srcCmake $dstCmake
Copy-Item -Force $ninja (Join-Path $dstCmake "bin\ninja.exe")

$props = Join-Path $PSScriptRoot "..\android\local.properties"
if (-not (Test-Path (Split-Path $props))) { throw "android/ not found. Run `expo prebuild --platform android` first." }
$cmakeDir = ($dstCmake -replace "\\", "/") -replace ":", "\:"
$lines = @()
if (Test-Path $props) { $lines = Get-Content $props | Where-Object { $_ -notmatch "^cmake\.dir=" } }
$lines += "cmake.dir=$cmakeDir"
Set-Content -Path $props -Value $lines -Encoding ASCII

Write-Host "OK  ninja $(& (Join-Path $dstCmake 'bin\ninja.exe') --version) in $dstCmake"
Write-Host "OK  wrote cmake.dir to $props"
