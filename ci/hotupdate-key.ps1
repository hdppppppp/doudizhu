#Requires -Version 7.2
[CmdletBinding()]
param(
    [string] $IdentityDir = "$env:LOCALAPPDATA/Rongxia/HotUpdate",
    [switch] $Upload
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $repo 'client/hotupdate.json'
$config = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
$secretPath = Join-Path $IdentityDir 'private-key.dpapi'
if (!(Test-Path -LiteralPath $secretPath)) {
    if ($config.publicKey) { throw 'An APK trust key already exists. Restore its private key instead of replacing it.' }
    $keys = (& node "$PSScriptRoot/hotupdate.mjs" keygen) | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$keys.privateKey) { throw 'Key generation failed' }
    [void](New-Item -ItemType Directory -Path $IdentityDir -Force)
    $secure = ConvertTo-SecureString -String $keys.privateKey -AsPlainText -Force
    try { $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $secretPath -Encoding utf8NoBOM }
    finally { $secure.Dispose() }
    $config.publicKey = $keys.publicKey
    $config.enabled = $true
    [System.IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json -Depth 8) + [Environment]::NewLine)
    $keys = $null
    Write-Output 'Created the APK public trust key and a Windows DPAPI-protected private key.'
}
if ($Upload) {
    $secure = ConvertTo-SecureString ((Get-Content -Raw -LiteralPath $secretPath).Trim())
    try {
        $plain = [System.Net.NetworkCredential]::new('', $secure).Password
        $plain | & gh secret set RONGXIA_HOTUPDATE_PRIVATE_KEY --repo $config.repository
        if ($LASTEXITCODE -ne 0) { throw 'Cannot configure the GitHub Actions signing secret' }
    } finally { $plain = $null; $secure.Dispose() }
    Write-Output 'Configured the GitHub Actions hot-update signing secret.'
}
