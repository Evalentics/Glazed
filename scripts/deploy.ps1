# Deploys Glazed for one customer: builds and deploys the stack, writes site/config.js from the
# stack outputs, uploads the site and clears the CloudFront cache.
#
# Usage:
#   ./scripts/deploy.ps1 -Customer raasa-bake            # stack and site
#   ./scripts/deploy.ps1 -Customer raasa-bake -SiteOnly  # site files only, no stack change
#
# Customer settings are read from customers/<Customer>.json.

param(
  [Parameter(Mandatory = $true)][string]$Customer,
  [switch]$SiteOnly
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

# Stops the script when the last native command failed. Input: what was being done.
function Assert-Ok([string]$What) {
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

$settingsFile = Join-Path $repo "customers/$Customer.json"
if (-not (Test-Path $settingsFile)) { throw "No settings file at customers/$Customer.json." }
$s = Get-Content $settingsFile -Raw | ConvertFrom-Json
$stack = "glazed-$($s.customerName)"
$aws = @('--profile', $s.awsProfile, '--region', $s.region)

# Check the SSO session first, so the script fails early with a clear message.
aws sts get-caller-identity @aws --query Account --output text | Out-Null
if ($LASTEXITCODE -ne 0) { throw "AWS session expired. Run: aws sso login --profile $($s.awsProfile)" }

if (-not $SiteOnly) {
  Write-Host "Building and deploying stack $stack..."
  $overrides = @("CustomerName=$($s.customerName)", "CustomerAdminEmail=$($s.customerAdminEmail)")
  if ($s.superAdminEmail) { $overrides += "SuperAdminEmail=$($s.superAdminEmail)" }
  if ($s.domainName) { $overrides += "DomainName=$($s.domainName)", "CertificateArn=$($s.certificateArn)" }

  sam build; Assert-Ok 'sam build'
  sam deploy --stack-name $stack @aws --capabilities CAPABILITY_IAM --resolve-s3 `
    --no-confirm-changeset --no-fail-on-empty-changeset --parameter-overrides @overrides
  Assert-Ok 'sam deploy'
}

# Read the stack outputs into a table, for example $out.BucketName.
$out = @{}
$raw = aws cloudformation describe-stacks --stack-name $stack @aws --query 'Stacks[0].Outputs' --output json
Assert-Ok 'Reading stack outputs'
foreach ($o in ($raw | ConvertFrom-Json)) { $out[$o.OutputKey] = $o.OutputValue }

# The browser needs the same limits as the Lambdas, so they are copied from src/shared/config.js.
$limits = node -e "const c=require('./src/shared/config');console.log(JSON.stringify({photoTypes:Object.keys(c.photo.contentTypes),photoMaxBytes:c.photo.maxBytes,categoryPattern:c.categoryPattern.source}))"
Assert-Ok 'Reading src/shared/config.js'
$limits = $limits | ConvertFrom-Json

$config = [ordered]@{
  region         = $s.region
  userPoolId     = $out.UserPoolId
  clientId       = $out.UserPoolClientId
  apiUrl         = $out.ApiUrl
  photoTypes     = $limits.photoTypes
  photoMaxBytes  = $limits.photoMaxBytes
  categoryPattern = $limits.categoryPattern
}
$json = $config | ConvertTo-Json -Compress
$configJs = "// Written by scripts/deploy.ps1 for stack $stack. Do not edit by hand.`nwindow.GLAZED_CONFIG = $json;`n"
[System.IO.File]::WriteAllText((Join-Path $repo 'site/config.js'), $configJs)

Write-Host "Uploading site to s3://$($out.BucketName)/site/ ..."
# No --delete: catalogue.json and branding.json live in the same folder but are written by Lambdas.
aws s3 sync site/ "s3://$($out.BucketName)/site/" @aws --exclude 'config.js' `
  --cache-control 'public, max-age=300' --only-show-errors
Assert-Ok 'Uploading site files'
# config.js changes with every stack change, so browsers must always check for a new copy.
aws s3 cp site/config.js "s3://$($out.BucketName)/site/config.js" @aws `
  --content-type 'text/javascript; charset=utf-8' --cache-control 'no-cache' --only-show-errors
Assert-Ok 'Uploading config.js'

# One wildcard path counts as a single invalidation (the first 1,000 a month are free).
$inv = aws cloudfront create-invalidation --distribution-id $out.DistributionId --paths '/*' `
  --profile $s.awsProfile --query 'Invalidation.Id' --output text
Assert-Ok 'Clearing the CloudFront cache'

$url = if ($s.domainName) { "https://$($s.domainName)" } else { $out.SiteUrl }
Write-Host "Done. Cache invalidation $inv takes about a minute."
Write-Host "Site:  $url"
Write-Host "Admin: $url/admin/"
