# Creates a sign-in for the admin console of one customer. Cognito emails a temporary password,
# and the person must choose a new one at first sign-in (FR-8, FR-10).
#
# Usage:
#   ./scripts/create-admin.ps1 -Customer raasa-bake -Email owner@example.com
#   ./scripts/create-admin.ps1 -Customer raasa-bake -Email you@evalentics.com -SuperAdmin
#
# -SuperAdmin puts the user in "superadmins" (branding and user management). Super admins can only
# be created this way or in the Cognito console, never from the admin console (FR-31).

param(
  [Parameter(Mandatory = $true)][string]$Customer,
  [Parameter(Mandatory = $true)][string]$Email,
  [switch]$SuperAdmin
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

$settingsFile = Join-Path $repo "customers/$Customer/settings.json"
# Older layout: one file per customer directly in customers/.
if (-not (Test-Path $settingsFile)) { $settingsFile = Join-Path $repo "customers/$Customer.json" }
if (-not (Test-Path $settingsFile)) { throw "No settings file at customers/$Customer/settings.json." }
$s = Get-Content $settingsFile -Raw | ConvertFrom-Json
$aws = @('--profile', $s.awsProfile, '--region', $s.region)

$Email = $Email.Trim().ToLower()
if ($Email -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { throw "'$Email' is not a valid email address." }
$group = if ($SuperAdmin) { 'superadmins' } else { 'admins' }

$poolId = aws cloudformation describe-stacks --stack-name "glazed-$($s.customerName)" @aws `
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text
if ($LASTEXITCODE -ne 0 -or -not $poolId) { throw "Could not read the user pool of stack glazed-$($s.customerName). Is your AWS session valid?" }

# Stop if the user already exists, so an existing password is never reset by accident.
aws cognito-idp admin-get-user --user-pool-id $poolId --username $Email @aws 2>$null | Out-Null
if ($LASTEXITCODE -eq 0) { throw "$Email already has an account. Use the Cognito console to change it." }

aws cognito-idp admin-create-user --user-pool-id $poolId --username $Email @aws `
  --desired-delivery-mediums EMAIL `
  --user-attributes "Name=email,Value=$Email" 'Name=email_verified,Value=true' --output text --query 'User.UserStatus' | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Creating $Email failed." }

aws cognito-idp admin-add-user-to-group --user-pool-id $poolId --username $Email --group-name $group @aws
if ($LASTEXITCODE -ne 0) { throw "$Email was created but could not be added to $group. Add it in the Cognito console." }

$url = if ($s.domainName) { "https://$($s.domainName)/admin/" } else { 'the /admin/ page of the site' }
Write-Host "Created $Email in '$group'. Cognito has emailed a temporary password, valid for 7 days."
Write-Host "Sign in at $url and choose a new password."
