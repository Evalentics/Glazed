# Checks a deployed customer stack against the security and operations requirements (NFR-3, NFR-8,
# NFR-14). Read-only: it changes nothing. Prints PASS or FAIL per check and exits with 1 on any FAIL.
#
# Usage: ./scripts/check-stack.ps1 -Customer raasa-bake

param([Parameter(Mandatory = $true)][string]$Customer)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$settingsFile = Join-Path $repo "customers/$Customer/settings.json"
# Older layout: one file per customer directly in customers/.
if (-not (Test-Path $settingsFile)) { $settingsFile = Join-Path $repo "customers/$Customer.json" }
if (-not (Test-Path $settingsFile)) { throw "No settings file at customers/$Customer/settings.json." }
$s = Get-Content $settingsFile -Raw | ConvertFrom-Json
$aws = @('--profile', $s.awsProfile, '--region', $s.region)
$stack = "glazed-$($s.customerName)"
$failures = 0

# Records one result. Inputs: description, whether it passed, and an optional detail.
function Check([string]$Name, [bool]$Ok, [string]$Detail = '') {
  $mark = if ($Ok) { 'PASS' } else { 'FAIL'; $script:failures++ }
  if ($Detail) { Write-Host "$mark  $Name ($Detail)" } else { Write-Host "$mark  $Name" }
}

$out = @{}
foreach ($o in (aws cloudformation describe-stacks --stack-name $stack @aws --query 'Stacks[0].Outputs' --output json | ConvertFrom-Json)) {
  $out[$o.OutputKey] = $o.OutputValue
}
$bucket = $out.BucketName
$site = if ($s.domainName) { "https://$($s.domainName)" } else { $out.SiteUrl }

# --- S3 ---
$pab = aws s3api get-public-access-block --bucket $bucket @aws --query PublicAccessBlockConfiguration --output json | ConvertFrom-Json
Check 'bucket blocks all public access' ($pab.BlockPublicAcls -and $pab.BlockPublicPolicy -and $pab.IgnorePublicAcls -and $pab.RestrictPublicBuckets)
$status = aws s3api get-bucket-policy-status --bucket $bucket @aws --query PolicyStatus.IsPublic --output text
Check 'bucket policy is not public' ($status -eq 'False')
$policy = aws s3api get-bucket-policy --bucket $bucket @aws --query Policy --output text | ConvertFrom-Json
$principals = @($policy.Statement | ForEach-Object { $_.Principal.Service })
Check 'only CloudFront may read the bucket' (($principals | Where-Object { $_ -ne 'cloudfront.amazonaws.com' }).Count -eq 0 -and $policy.Statement[0].Condition.StringEquals.'AWS:SourceArn' -like '*distribution/*')
$versioning = aws s3api get-bucket-versioning --bucket $bucket @aws --query Status --output text
Check 'bucket versioning is on (NFR-14)' ($versioning -eq 'Enabled')
$cors = aws s3api get-bucket-cors --bucket $bucket @aws --query 'CORSRules[0].AllowedOrigins' --output json | ConvertFrom-Json
Check 'bucket CORS allows only the site' (($cors | Where-Object { $_ -eq '*' }).Count -eq 0) ($cors -join ', ')

# --- Web ---
Check 'originals cannot be read from the web' ((curl.exe -s -o NUL -w '%{http_code}' "$site/originals/x.jpg") -eq '403')
$redirect = curl.exe -s -o NUL -w '%{http_code}' ("http://" + ($site -replace '^https://', '') + '/')
Check 'plain HTTP redirects to HTTPS' ($redirect -eq '301')
$headers = (curl.exe -s -D - -o NUL "$site/") -join "`n"
Check 'HSTS header' ($headers -match '(?im)^strict-transport-security: max-age=31536000')
Check 'X-Content-Type-Options header' ($headers -match '(?im)^x-content-type-options: nosniff')
Check 'X-Frame-Options header' ($headers -match '(?im)^x-frame-options: DENY')
Check 'Referrer-Policy header' ($headers -match '(?im)^referrer-policy: strict-origin-when-cross-origin')
Check 'Permissions-Policy header' ($headers -match '(?im)^permissions-policy: camera=\(\)')
$csp = ([regex]'(?im)^content-security-policy: (.+)$').Match($headers).Groups[1].Value
Check 'CSP present' ($csp -ne '')
Check 'CSP allows no inline or eval code' ($csp -notmatch 'unsafe-inline|unsafe-eval')
Check 'CSP has no broad wildcard hosts' ($csp -notmatch 'https://\*\.amazonaws\.com|\*\.amazoncognito|\s\*(\s|;)')
Check 'CSP blocks framing' ($csp -match "frame-ancestors 'none'")

# --- API ---
$api = $out.ApiUrl
Check 'API rejects calls without a token' ((curl.exe -s -o NUL -w '%{http_code}' -X POST "$api/upload-url") -eq '401')
$apiCors = aws apigatewayv2 get-apis @aws --query "Items[?ApiEndpoint=='$api'].CorsConfiguration.AllowOrigins | [0]" --output json | ConvertFrom-Json
Check 'API CORS allows only the site' ($apiCors.Count -gt 0 -and ($apiCors | Where-Object { $_ -eq '*' }).Count -eq 0) ($apiCors -join ', ')

# --- Lambda and logs ---
$fns = @('presign', 'photos', 'build-catalogue', 'branding', 'users', 'orders', 'categories') | ForEach-Object { "glazed-$($s.customerName)-$_" }
$roles = @($fns | ForEach-Object { aws lambda get-function-configuration --function-name $_ @aws --query Role --output text })
Check 'each Lambda has its own IAM role' (($roles | Select-Object -Unique).Count -eq $fns.Count)
$wildcard = $false
foreach ($role in $roles) {
  $name = $role.Split('/')[-1]
  foreach ($p in (aws iam list-role-policies --role-name $name --profile $s.awsProfile --query PolicyNames --output json | ConvertFrom-Json)) {
    $doc = aws iam get-role-policy --role-name $name --policy-name $p --profile $s.awsProfile --query PolicyDocument --output json | ConvertFrom-Json
    foreach ($st in $doc.Statement) { if (@($st.Action) -contains '*' -or @($st.Action) -match '^s3:\*$' -or @($st.Resource) -contains '*') { $wildcard = $true } }
  }
}
Check 'no Lambda policy grants "*" actions or resources' (-not $wildcard)
$retention = @($fns | ForEach-Object { aws logs describe-log-groups --log-group-name-prefix "/aws/lambda/$_" @aws --query 'logGroups[0].retentionInDays' --output text })
Check 'Lambda logs kept 14 days (NFR-8)' (($retention | Where-Object { $_ -ne '14' }).Count -eq 0) ($retention -join ', ')
$concurrency = aws lambda get-function-concurrency --function-name "glazed-$($s.customerName)-build-catalogue" @aws --query ReservedConcurrentExecutions --output text
Check 'catalogue builder runs one at a time (FR-23)' ($concurrency -eq '1')

# --- Cognito ---
$pool = aws cognito-idp describe-user-pool --user-pool-id $out.UserPoolId @aws --query UserPool --output json | ConvertFrom-Json
Check 'self sign-up is disabled (FR-8)' ($pool.AdminCreateUserConfig.AllowAdminCreateUserOnly -eq $true)

# --- Repository ---
Push-Location $repo
# This script is excluded because it contains the search patterns themselves.
$secretHits = git grep -n -I -E '(AKIA[0-9A-Z]{16}|aws_secret_access_key|-----BEGIN [A-Z ]*PRIVATE KEY)' -- . ':!scripts/check-stack.ps1' 2>$null
Pop-Location
Check 'no AWS keys or private keys in the repository' (-not $secretHits)

Write-Host ''
if ($failures -gt 0) { Write-Host "$failures check(s) failed."; exit 1 }
Write-Host 'All checks passed.'
