# ParentLedger — cut Stripe expense payments over to live mode.
#
# Prerequisites:
#   $env:STRIPE_LIVE_SECRET_KEY = "sk_live_..."
#   $env:STRIPE_LIVE_WEBHOOK_SECRET = "whsec_..."
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts/stripe-go-live.ps1

param(
  [switch]$SkipDeploy,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$Project = "parentledger-prod"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $Root

$liveKey = ""
if ($env:STRIPE_LIVE_SECRET_KEY) { $liveKey = $env:STRIPE_LIVE_SECRET_KEY.Trim() }
$liveWhsec = ""
if ($env:STRIPE_LIVE_WEBHOOK_SECRET) { $liveWhsec = $env:STRIPE_LIVE_WEBHOOK_SECRET.Trim() }

if (-not ($liveKey.StartsWith("sk_live_") -or $liveKey.StartsWith("rk_live_"))) {
  throw "Set STRIPE_LIVE_SECRET_KEY to a live key (sk_live_…)."
}
if (-not $liveWhsec.StartsWith("whsec_")) {
  throw "Set STRIPE_LIVE_WEBHOOK_SECRET to a live webhook signing secret (whsec_…)."
}

Write-Host "==> Validating live Stripe key against Stripe API"
$acctJson = curl.exe -sS https://api.stripe.com/v1/account -u "${liveKey}:"
if ($LASTEXITCODE -ne 0) { throw "Stripe account lookup failed" }
if ($acctJson -match '"error"') {
  Write-Host $acctJson
  throw "Live key did not return a valid Stripe account"
}
Write-Host "    Stripe account OK"

if ($DryRun) {
  Write-Host "Dry run — would set Firebase secrets and flip production flags."
  exit 0
}

Write-Host "==> Setting Firebase secret STRIPE_SECRET_KEY (live)"
$liveKey | firebase functions:secrets:set STRIPE_SECRET_KEY --project $Project --data-file=-
if ($LASTEXITCODE -ne 0) { throw "Failed to set STRIPE_SECRET_KEY" }

Write-Host "==> Setting Firebase secret STRIPE_WEBHOOK_SECRET (live)"
$liveWhsec | firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --project $Project --data-file=-
if ($LASTEXITCODE -ne 0) { throw "Failed to set STRIPE_WEBHOOK_SECRET" }

Write-Host "==> Flipping Firestore feature flags to production"
Push-Location (Join-Path $Root "functions")
# Resolve firebase-admin from functions/node_modules
$env:NODE_PATH = (Join-Path (Get-Location) "node_modules")
node --input-type=module -e "import { createRequire } from 'module'; const require = createRequire(process.cwd() + '/'); const { initializeApp } = require('firebase-admin/app'); const { getFirestore, FieldValue } = require('firebase-admin/firestore'); initializeApp({ projectId: 'parentledger-prod' }); const db = getFirestore(); await db.collection('appConfig').doc('featureFlags').set({ payments_sandbox_enabled: false, payments_production_enabled: true, updatedBy: 'stripe-go-live', updatedAt: FieldValue.serverTimestamp() }, { merge: true }); const d = (await db.collection('appConfig').doc('featureFlags').get()).data(); console.log(JSON.stringify({ sandbox: d.payments_sandbox_enabled, production: d.payments_production_enabled }));"
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Failed to update feature flags" }
Pop-Location

if (-not $SkipDeploy) {
  Write-Host "==> Redeploying Stripe-dependent functions"
  firebase deploy --only functions:stripeFinanceWebhook,functions:startPaymentAccountOnboarding,functions:acceptPaymentTerms,functions:createReimbursementCheckout --project $Project
  if ($LASTEXITCODE -ne 0) { throw "Function deploy failed" }
}

Write-Host ""
Write-Host "Go-live complete."
Write-Host "Rotate the live secret key in Stripe Dashboard — it was used in an interactive session."
Write-Host "Dashboard: https://dashboard.stripe.com/apikeys"
