<#
.SYNOPSIS
  Safe deployment helper for La Drizzle POS (Supabase Edge Function + Migrations).
  Run AFTER signing in via: npx supabase login

.EXAMPLE
  .\scripts\deploy-supabase.ps1 -ProjectRef ejrzdkkpjwmmlebtathq
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectRef
)

$ErrorActionPreference = 'Stop'

Write-Host "=== La Drizzle POS Supabase Deployment ===" -ForegroundColor Cyan
Write-Host "Target Project Ref: $ProjectRef"
Write-Host "Checking Supabase CLI login..."
npx --yes supabase projects list | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Error "Not logged in to Supabase CLI. Run 'npx supabase login' in your terminal first, then re-run this script."
  exit 1
}

Write-Host "1) Linking project $ProjectRef ..." -ForegroundColor Yellow
npx --yes supabase link --project-ref $ProjectRef
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "2) IMPORTANT: Before pushing DB migrations to a live database:" -ForegroundColor Yellow
Write-Host "   - Take a backup in Supabase Dashboard -> Database -> Backups."
Write-Host "   - Verify existing public.user_roles rows where role = 'owner'."
Write-Host "   - For an existing populated database, apply ONLY these two additive migrations"
Write-Host "     (in Supabase SQL Editor, in exact order):"
Write-Host "       a) supabase/migrations/20261228000100_la_drizzle_pos_schema.sql"
Write-Host "       b) supabase/migrations/20261228000200_la_drizzle_transactional_rpcs.sql"
Write-Host "   - (Do NOT run 20260228_add_signup_function.sql after 20261228000100.)"
Write-Host ""

$deployFn = Read-Host "Deploy the 'pos-api' Edge Function now? (y/n)"
if ($deployFn -eq 'y' -or $deployFn -eq 'Y') {
  Write-Host "3) Deploying Edge Function 'pos-api' (--no-verify-jwt)..." -ForegroundColor Yellow
  npx --yes supabase functions deploy pos-api --no-verify-jwt
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Write-Host "Edge Function 'pos-api' deployed successfully!" -ForegroundColor Green
}

Write-Host ""
Write-Host "4) Next step (run once in Supabase SQL Editor after creating your Admin user in Auth):" -ForegroundColor Cyan
Write-Host "   SELECT public.pos_provision_admin('<YOUR_ADMIN_AUTH_USER_UUID>');"
Write-Host ""
Write-Host "Done!" -ForegroundColor Green
