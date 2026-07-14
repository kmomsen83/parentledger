# Builds dist/ for Firebase Hosting: Flutter web at site root + static pages + admin.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $Root

Write-Host "==> Generate ParentLedger favicon + PWA icons from emblem.svg"
node scripts/generate-web-icons.mjs
if ($LASTEXITCODE -ne 0) {
  throw "generate-web-icons.mjs failed with exit code $LASTEXITCODE"
}

Write-Host "==> flutter build web --release --base-href=/ (JS + CanvasKit for all browsers)"
flutter build web --release --base-href=/ --no-wasm-dry-run
if ($LASTEXITCODE -ne 0) {
  throw "flutter build web failed with exit code $LASTEXITCODE"
}

# Force CanvasKit renderer and disable deprecated service worker (fewer cache issues in Safari/Firefox).
$Bootstrap = Join-Path $Root "build\web\flutter_bootstrap.js"
if (Test-Path $Bootstrap) {
  Write-Host "==> Patch flutter_bootstrap.js for cross-browser CanvasKit load"
  $js = Get-Content $Bootstrap -Raw
  $js = $js -replace '_flutter\.loader\.load\(\{[\s\S]*?\}\);', @'
_flutter.loader.load({
  config: { renderer: "canvaskit" }
});
'@
  Set-Content -Path $Bootstrap -Value $js -NoNewline
}

$Dist = Join-Path $Root "dist"
if (Test-Path $Dist) {
  Remove-Item -Recurse -Force $Dist
}
New-Item -ItemType Directory -Path $Dist | Out-Null

Write-Host "==> Copy Flutter web build to dist/ (site root)"
Copy-Item -Path (Join-Path $Root "build\web\*") -Destination $Dist -Recurse -Force

Write-Host "==> Overlay static pages from public/ (skip index.html; Flutter owns /)"
$Public = Join-Path $Root "public"
Get-ChildItem -Path $Public -Force | ForEach-Object {
  if ($_.Name -eq "index.html") {
    return
  }
  Copy-Item -Path $_.FullName -Destination $Dist -Recurse -Force
}

Write-Host "==> Hosting dist ready at $Dist"
