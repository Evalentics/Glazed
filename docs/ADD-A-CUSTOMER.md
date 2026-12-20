# Add a customer

Steps to give a new customer their own Glazed portal. Allow about an hour, most of it waiting for DNS. Replace `sweet-crumbs` and the example values with the customer's own.

## 1. Before you start

- Sign in to AWS: `aws sso login --profile AdministratorAccess-897768184156`
- Get from the customer: shop name, owner's email, and (optional) the domain they own plus access to its DNS settings.
- Choose a customer name: 2 to 30 lowercase letters, digits or hyphens, for example `sweet-crumbs`. It appears in every resource name and cannot be changed later without a new stack.

## 2. Certificate for a custom domain (skip if no domain)

The certificate must be in `us-east-1`, because CloudFront only uses certificates from there.

```
aws acm request-certificate --domain-name sweetcrumbs.com --subject-alternative-names www.sweetcrumbs.com `
  --validation-method DNS --region us-east-1 --profile AdministratorAccess-897768184156 `
  --tags Key=Project,Value=glazed Key=Customer,Value=sweet-crumbs
```

Show the two DNS records ACM needs:

```
aws acm describe-certificate --certificate-arn <arn> --region us-east-1 --profile AdministratorAccess-897768184156 `
  --query Certificate.DomainValidationOptions[].ResourceRecord
```

Add both as CNAME records at the customer's DNS provider. Some providers add the domain to the name for you, so enter only the part before the domain. Wait until the status is `ISSUED`, usually a few minutes:

```
aws acm describe-certificate --certificate-arn <arn> --region us-east-1 --profile AdministratorAccess-897768184156 --query Certificate.Status
```

## 3. Settings file

Create `customers/sweet-crumbs.json`:

```json
{
  "customerName": "sweet-crumbs",
  "customerAdminEmail": "owner@sweetcrumbs.com",
  "superAdminEmail": "admin@evalentics.com",
  "domainName": "sweetcrumbs.com",
  "certificateArn": "arn:aws:acm:us-east-1:897768184156:certificate/...",
  "awsProfile": "AdministratorAccess-897768184156",
  "region": "us-east-1"
}
```

Without a domain, set `domainName` and `certificateArn` to empty strings. The site is then served on its CloudFront address.

## 4. Deploy

```
./scripts/deploy.ps1 -Customer sweet-crumbs
```

The first deploy takes about 10 minutes, mostly for CloudFront. When it finishes:

- The owner and the super admin each get an email with a temporary password.
- The script prints the site and admin addresses.

## 5. Point the domain at the site (skip if no domain)

Read the CloudFront name:

```
aws cloudformation describe-stacks --stack-name glazed-sweet-crumbs --region us-east-1 --profile AdministratorAccess-897768184156 `
  --query "Stacks[0].Outputs[?OutputKey=='CloudFrontDomain'].OutputValue" --output text
```

At the DNS provider:

| Name | Type | Value |
|---|---|---|
| `www` | CNAME | the CloudFront name |
| `@` (bare domain) | ALIAS or ANAME (also called CNAME flattening) | the CloudFront name |

Remove any old A or AAAA records for `@` and `www` first, for example parking pages. If the provider has no ALIAS or ANAME, use its "redirect" feature to send the bare domain to `https://www...`.

## 6. Branding

Until the branding editor (M5b) exists:

1. Put the logo and favicon in the bucket under `branding/` (`logo.webp`, `favicon-32.png`, `favicon-192.png`). A transparent background works best.
2. Edit the colour variables at the top of `site/styles.css` and the name and tagline in `site/index.html`.
3. Run `./scripts/deploy.ps1 -Customer sweet-crumbs -SiteOnly`.

Keep brown-on-cream style text contrast at 4.5:1 or more. Light accent colours such as gold are fine for lines and borders but not for text.

> These site files are shared by all customers, so this step changes every customer's look on their next deploy. M5b moves branding into each customer's own `branding.json` and removes this limitation.

## 7. Check

```
./scripts/check-stack.ps1 -Customer sweet-crumbs
```

All checks should pass. Then by hand:

- Open the site. With no photos it says "Photos are coming soon."
- Sign in at `/admin/` with the owner's temporary password, set a new one, create a category and upload a photo. It should be live within about 30 seconds.
- Delete the test photo.

## 8. Hand over

Send the owner the admin address and tell them to look for the email from `no-reply@verificationemail.com`. More admins: `./scripts/create-admin.ps1 -Customer sweet-crumbs -Email person@sweetcrumbs.com`.

## Cost

About 25 to 160 rupees a month per customer at fewer than 10,000 page views and 2,000 photos. The free tiers for SQS, Lambda, API Gateway and Cognito are shared by all customers in the account.
