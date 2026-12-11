$ErrorActionPreference = 'Stop'
# Resolve inputs relative to this script, not the caller's working directory.
# The manifest version determines the release archive's filename.
$root = $PSScriptRoot
$manifest = Get-Content -LiteralPath (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version
# Keep the generated archive name valid and predictable.
if ($version -notmatch '^\d+(\.\d+){0,3}$') {
  throw 'The manifest version is not a valid extension version.'
}

# Package only the extension's runtime files, required assets, and notices.
# Keeping this list explicit prevents test fixtures or local build output from
# being included merely because they exist in the repository.
$files = @(
  'manifest.json',
  'settings.js',
  'content.js',
  'background.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'package.ps1',
  'LICENSE',
  'NOTICE',
  'icons/icon-16-source.svg',
  'icons/icon-48.svg',
  'icons/icon-16.png',
  'icons/icon-48.png',
  'icons/icon-128.png'
)
# Use an explicit allowlist so tests and generated files are not included accidentally.
foreach ($file in $files) {
  if (-not (Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) {
    throw "Missing extension file: $file"
  }
}

# Recreate the versioned archive and preserve repository-relative entry names.
# Dispose the archive before the underlying stream so its directory is written.
$outputDirectory = Join-Path $root 'dist'
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
$output = Join-Path $outputDirectory "os-theme-adapter-$version.zip"
# Write each approved file at its repository-relative path in the archive.
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream = [System.IO.File]::Open($output, [System.IO.FileMode]::Create)
try {
  $archive = New-Object System.IO.Compression.ZipArchive($stream, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($file in $files) {
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $archive, (Join-Path $root $file), $file,
        [System.IO.Compression.CompressionLevel]::Optimal
      ) | Out-Null
    }
  } finally {
    $archive.Dispose()
  }
} finally {
  $stream.Dispose()
}
Write-Output "Created $output"
