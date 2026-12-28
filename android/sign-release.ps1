#Requires -Version 7.2
# Run locally on Windows. Input artifacts have already been extracted and
# downloaded from a trusted release build into out/rongxia-<abi>-release-unsigned.
[CmdletBinding()]
param(
    [string] $JavaHome = $env:JAVA_HOME,
    [string] $BuildTools = "$env:ANDROID_HOME/build-tools/36.0.0",
    [string] $IdentityDir = "$env:LOCALAPPDATA/Rongxia/Signing",
    [string] $InputRoot
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
if (!$InputRoot) { $InputRoot = "$repo/out" }
$version = Get-Content -Raw -LiteralPath "$repo/client/version.json" | ConvertFrom-Json
$name = $version.name
if ($name -notmatch '^\d+\.\d+\.\d+$' -or $version.code -le 1) { throw 'Invalid release version' }
$pin = (Get-Content -Raw -LiteralPath "$PSScriptRoot/release-cert.sha256").Trim()
if ($pin -notmatch '^[a-f0-9]{64}$') { throw 'Missing release certificate fingerprint' }
$java = (Get-Item -LiteralPath "$JavaHome/bin/java.exe").FullName
$signer = (Get-Item -LiteralPath "$BuildTools/lib/apksigner.jar").FullName
$store = (Get-Item -LiteralPath "$IdentityDir/rongxia-release.p12").FullName
$secret = (Get-Item -LiteralPath "$IdentityDir/password.dpapi").FullName
$destination = "$repo/out/release/v$name"
$pending = "$repo/out/release/.sign-$([Guid]::NewGuid().ToString('N'))"
if (Test-Path -LiteralPath $destination) { throw "Release directory already exists. Preserve or move the previous build first." }
$abis = 'arm64-v8a', 'x86_64'
$inputs = @{}
# Do all inspection before opening the key. Do not sign arbitrary local files.
foreach ($abi in $abis) {
    $base = "rongxia-$abi-release-unsigned"
    $folder = Join-Path $InputRoot $base
    $apk = (Get-Item -LiteralPath "$folder/$base.apk").FullName
    $digest = (Get-FileHash -LiteralPath $apk).Hash.ToLowerInvariant()
    $manifest = (Get-Content -LiteralPath "$folder/SHA256SUMS" -Raw).Trim()
    if ($manifest -ne "$digest  $base.apk") { throw "Unsigned APK checksum mismatch for $abi" }
    $info = & "$BuildTools/aapt.exe" dump badging $apk
    if ($LASTEXITCODE -ne 0 -or ($info -match '^application-debuggable') -or
        !($info -match "^package: name='io\.github\.hdppppppp\.doudizhu' versionCode='$($version.code)' versionName='$([regex]::Escape($name))'") -or
        !($info -match "^launchable-activity: name='com\.cocos\.game\.RongxiaActivity'") -or
        !($info -match "^native-code: '$abi'\s*$")) {
        throw "Release identity, build type, version or architecture mismatch for $abi"
    }
    & "$BuildTools/zipalign.exe" -c -P 16 4 $apk
    if ($LASTEXITCODE -ne 0) { throw "APK alignment mismatch for $abi" }
    $archive = [System.IO.Compression.ZipFile]::OpenRead($apk)
    try {
        if ($archive.Entries.FullName -match '^META-INF/.*\.(RSA|DSA|EC|SF)$') { throw 'Already signed' }
        $reader = [System.IO.StreamReader]::new($archive.GetEntry('assets/src/settings.json').Open())
        try { $settings = $reader.ReadToEnd() | ConvertFrom-Json -AsHashtable }
        finally { $reader.Dispose() }
        if ($settings.engine.debug -or $settings.splashScreen.totalTime -ne 0) { throw 'Unexpected Cocos configuration' }
    } finally { $archive.Dispose() }
    $inputs[$abi] = $apk
}
[void](New-Item -ItemType Directory -Path $pending)
$checks = @()
foreach ($abi in $abis) {
    $file = "rongxia-$name-$abi.apk"
    $output = "$pending/$file"
    $password = ConvertTo-SecureString (Get-Content -Raw -LiteralPath $secret)
    try {
        $env:RX_ANDROID_KEY_PASS = [System.Net.NetworkCredential]::new('', $password).Password
        & $java -jar $signer sign --ks $store --ks-type PKCS12 --ks-key-alias rongxia --ks-pass env:RX_ANDROID_KEY_PASS --key-pass env:RX_ANDROID_KEY_PASS --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out $output $inputs[$abi]
        if ($LASTEXITCODE -ne 0) { throw "Signing failed for $abi" }
    } finally {
        Remove-Item -LiteralPath Env:RX_ANDROID_KEY_PASS -ErrorAction SilentlyContinue
        $password.Dispose()
    }
    $verify = & $java '-Duser.language=en' -jar $signer verify --verbose --print-certs $output
    if ($LASTEXITCODE -ne 0 -or !($verify -match "^Signer #1 certificate SHA-256 digest: $pin$") -or
        !($verify -match '^Number of signers: 1$')) { throw "Unverified release certificate for $abi" }
    foreach ($scheme in 1,2,3) {
        if (!($verify -match "^Verified using v$scheme scheme .*: true$")) { throw "Missing v$scheme signature" }
    }
    & "$BuildTools/zipalign.exe" -c -P 16 4 $output
    if ($LASTEXITCODE -ne 0) { throw "Signed APK alignment mismatch for $abi" }
    $verify | Where-Object { $_ -match '^Verified using v[123] scheme|^Signer #1 certificate SHA-256' }
    $checks += "$((Get-FileHash -LiteralPath $output).Hash.ToLowerInvariant())  $file"
}
[System.IO.File]::WriteAllText("$pending/SHA256SUMS", ($checks -join "`n") + "`n")
# Publish the pair together after both signatures and checksums are verified.
[System.IO.Directory]::Move($pending, $destination)
Write-Output $destination
Write-Output $checks
