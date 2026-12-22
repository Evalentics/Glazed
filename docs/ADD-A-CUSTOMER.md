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

Create the folder `customers/sweet-crumbs/` with `settings.json`:

```json
{
  "customerName": "sweet-crumbs",
  "customerAdminEmail": "owner@sweetcrumbs.com",
  "superAdminEmail": "admin@evalentics.com",
  "domainName": "sweetcrumbs.com",
  "certificateArn": "arn:aws:acm:us-east-1:897768184156:certificate/...",
  "awsProfile": "AdministratorAccess-897768184156",
  "region": "us-east-1",
  "codePrefix": "SC"
}
```

Without a domain, set `domainName` and `certificateArn` to empty strings. The site is then served on its CloudFront address.

`codePrefix` starts every cake code: `SC` gives `SC-0001`, `SC-0002` and so on. Use 1 to 5 capital letters, usually the shop's initials. Choose it before the first deploy: changing it later gives every cake a new code, and links already sent on WhatsApp stop working.

`timeZone` (optional, default `Asia/Kolkata`) is the shop's time zone, for example `Asia/Dubai`. Category priority periods start and end at midnight in this zone (FR-53).

Files that only this customer's website needs, such as a Google Search Console verification file (`google….html`), go in `customers/sweet-crumbs/site/`. `deploy.ps1` uploads them to the site's root on every deploy, so `customers/sweet-crumbs/site/google1234.html` is served at `https://<domain>/google1234.html`. Do not put `index.html`, `config.js`, `branding.json`, `catalogue.json`, `robots.txt` or `sitemap.xml` there; the product writes those.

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

Each customer's look lives in their own `branding.json`. Nothing in the shared site files is customer-specific.

The easy way: sign in at `/admin/` as the super admin, open **Branding**, upload the logo and favicon, set the name, tagline, colours, fonts and contact details, and press **Save**. The preview shows the result before saving, and visitors see it within about a minute.

Optional: put a starting look in the customer file before the first deploy, so the site never shows the product defaults:

```json
"branding": {
  "businessName": "Sweet Crumbs",
  "tagline": "Custom cakes",
  "colors": { "primary": "#7a2e4a", "secondary": "#e8c3cf", "background": "#fffaf6", "text": "#2b1d22" },
  "fonts": { "heading": "Palatino", "body": "System" },
  "contact": { "whatsapp": "+919876543210" }
}
```

The WhatsApp number is where customers' **Order on WhatsApp** messages go. Include the country code (`+91` for India). Without a number, the order button is hidden. The super admin can change it any time in **Branding** under "WhatsApp number".

`deploy.ps1` writes it only when the bucket has no `branding.json` yet, so it never overwrites what the super admin saved later. Logos must be uploaded through the editor, or copied to `branding/` in the bucket and named in the file as `"logo": "branding/logo.webp"`.

Keep text and primary colours at a contrast of 4.5:1 or more on the background; the editor warns when they are lower. Light accent colours such as gold are fine as the secondary colour, which is used only for lines and borders.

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
