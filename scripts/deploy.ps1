# Deploys Glazed for one customer: builds and deploys the stack, writes site/config.js from the
# stack outputs, uploads the site and clears the CloudFront cache.
#
# Usage:
#   ./scripts/deploy.ps1 -Customer raasa-bake            # stack and site
#   ./scripts/deploy.ps1 -Customer raasa-bake -SiteOnly  # site files only, no stack change
#
# Customer settings are read from customers/<Customer>/settings.json. Files in customers/<Customer>/site/
# (for example a Google verification file) are uploaded to that customer's site only.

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

$settingsFile = Join-Path $repo "customers/$Customer/settings.json"
# Older layout: one file per customer directly in customers/.
if (-not (Test-Path $settingsFile)) { $settingsFile = Join-Path $repo "customers/$Customer.json" }
if (-not (Test-Path $settingsFile)) { throw "No settings file at customers/$Customer/settings.json." }
$s = Get-Content $settingsFile -Raw | ConvertFrom-Json
$stack = "glazed-$($s.customerName)"
$aws = @('--profile', $s.awsProfile, '--region', $s.region)

# Check the SSO session first, so the script fails early with a clear message.
aws sts get-caller-identity @aws --query Account --output text | Out-Null
if ($LASTEXITCODE -ne 0) { throw "AWS session expired. Run: aws sso login --profile $($s.awsProfile)" }

if (-not $SiteOnly) {
  Write-Host "Building and deploying stack $stack..."
  $overrides = @("CustomerName=$($s.customerName)", "CustomerAdminEmail=$($s.customerAdminEmail)")
  # Start of every cake code, for example RB-0001 (FR-37). Set it once and never change it.
  if ($s.codePrefix) { $overrides += "CodePrefix=$($s.codePrefix)" }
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
# Node writes the JSON itself, so the font stacks keep their quotes exactly.
$shared = node -e "const c=require('./src/shared/config');console.log(JSON.stringify({descriptionMax:c.photoDetails.descriptionMax,photoTypes:Object.keys(c.photo.contentTypes),photoMaxBytes:c.photo.maxBytes,categoryPattern:c.categoryPattern.source,assetTypes:Object.keys(c.asset.contentTypes),assetMaxBytes:c.asset.maxBytes,fontStacks:c.fonts,shrink:c.shrink,bulk:c.bulk,detailLimits:c.photoDetails}))"
Assert-Ok 'Reading src/shared/config.js'

# What is deployed, shown at the bottom of the admin console so issues can be traced to a release:
# the version from package.json, the git commit, whether there were uncommitted changes, and when.
$version = node -p "require('./package.json').version"
Assert-Ok 'Reading package.json'
$commit = git rev-parse --short HEAD 2>$null
if ($LASTEXITCODE -ne 0 -or -not $commit) { $commit = 'unknown' }
$dirty = [bool](git status --porcelain 2>$null | Where-Object { $_ -notmatch 'site/config\.js$' })

$stackPart = [ordered]@{
  region     = $s.region
  userPoolId = $out.UserPoolId
  clientId   = $out.UserPoolClientId
  apiUrl     = $out.ApiUrl
  # The shop's time zone, so category priority periods start at its midnight (FR-53).
  timeZone   = $(if ($s.timeZone) { $s.timeZone } else { 'Asia/Kolkata' })
  build      = [ordered]@{
    version    = "$version".Trim()
    commit     = "$commit".Trim()
    dirty      = $dirty
    deployedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  }
} | ConvertTo-Json -Compress -Depth 3
$configJs = "// Written by scripts/deploy.ps1 for stack $stack. Do not edit by hand.`n" +
  "window.GLAZED_CONFIG = Object.assign($stackPart, $shared);`n"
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

# Files for this customer only, such as a search engine verification file. They are uploaded after
# the shared site, so a customer file with the same name wins. Do not put index.html, config.js,
# branding.json, catalogue.json, robots.txt or sitemap.xml here; those are written by the product.
$customerSite = Join-Path (Split-Path -Parent $settingsFile) 'site'
if ((Split-Path -Leaf $settingsFile) -eq 'settings.json' -and (Test-Path $customerSite)) {
  aws s3 sync $customerSite "s3://$($out.BucketName)/site/" @aws --cache-control 'public, max-age=300' --only-show-errors
  Assert-Ok "Uploading customers/$Customer/site"
}

# First deploy only: write branding.json from the defaults and the customer file. After that the
# super admin's saved branding is the source of truth and is never overwritten (FR-33).
# list-objects-v2 is used instead of head-object, because a missing object makes head-object write
# to stderr, which PowerShell 5.1 turns into a fatal error under $ErrorActionPreference = 'Stop'.
$found = aws s3api list-objects-v2 --bucket $out.BucketName --prefix site/branding.json @aws --query 'Contents[0].Key' --output text
Assert-Ok 'Checking for branding.json'
if ($found -ne 'site/branding.json') {
  Write-Host 'No branding.json yet. Writing the starting branding...'
  # Node writes the file, because PowerShell 5.1 would garble non-ASCII text such as "•" in a pipe.
  $seedFile = Join-Path ([System.IO.Path]::GetTempPath()) "glazed-branding-$($s.customerName).json"
  node scripts/branding-seed.js $settingsFile $seedFile
  Assert-Ok 'Building the starting branding'
  aws s3 cp $seedFile "s3://$($out.BucketName)/site/branding.json" @aws `
    --content-type 'application/json' --cache-control 'public, max-age=60' --only-show-errors
  Assert-Ok 'Uploading branding.json'
  Remove-Item $seedFile
}

# One wildcard path counts as a single invalidation (the first 1,000 a month are free).
# The upload replaced index.html with the repo's copy, which has no search tags yet. Ask the
# catalogue builder to run, so it writes them back within seconds (FR-55).
aws sqs send-message --queue-url $out.CatalogueQueueUrl --message-body '{"reason":"deploy"}' @aws --output text --query MessageId | Out-Null
Assert-Ok 'Asking the catalogue builder to run'

$inv = aws cloudfront create-invalidation --distribution-id $out.DistributionId --paths '/*' `
  --profile $s.awsProfile --query 'Invalidation.Id' --output text
Assert-Ok 'Clearing the CloudFront cache'

$url = if ($s.domainName) { "https://$($s.domainName)" } else { $out.SiteUrl }
Write-Host "Done. Cache invalidation $inv takes about a minute."
Write-Host "Site:  $url"
Write-Host "Admin: $url/admin/"
