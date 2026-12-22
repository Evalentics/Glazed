# Glazed

**Version 1.0.0** · [Release notes](docs/RELEASE-NOTES-1.0.0.md) · [Changelog](CHANGELOG.md) · [User guide](docs/USER_GUIDE.md)

Glazed is a white-label cake catalogue portal. Visitors browse cake photos by category. Shop staff sign in at `/admin/` to upload and delete photos, and the site updates itself within about 30 seconds. Each customer gets its own AWS stack: its own bucket, sign-in pool and web address.

First customer: Raasa Bake, live at https://raasabake.com.

| Document | What it covers |
|---|---|
| `docs/USER_GUIDE.md` | How shop staff and super admins use the admin console |
| `CHANGELOG.md`, `docs/RELEASE-NOTES-1.0.0.md` | What each version contains |
| `docs/HANDOVER.md` | Current state, private data files and how to continue the work |
| `tests/e2e/README.md` | Live end-to-end checks of a deployed stack |
| `REQUIREMENTS.md` | What the product must do |
| `TASKS.md` | Task status per milestone |
| `docs/ARCHITECTURE.md` | How it works and why each AWS service is used |
| `docs/API.md` | The admin API |
| `docs/ADD-A-CUSTOMER.md` | Step list for a new customer |
| `docs/EXTENDING.md` | How to add a setting, a branding field or an API endpoint |

## Prerequisites

- AWS access through an SSO CLI profile. This project uses `AdministratorAccess-897768184156` in `us-east-1`. No access keys are used.
- AWS CLI v2, AWS SAM CLI, Node.js 22 and Git.
- Windows PowerShell 5.1 or PowerShell 7 for the scripts.
- For a custom domain: access to the domain's DNS records.

Sign in to AWS before running any script:

```
aws sso login --profile AdministratorAccess-897768184156
```

## Quick start for developers

```
npm install          # ESLint for the repo
npm run lint
npm test             # unit tests for keys, validation, catalogue building and API helpers
```

Lambda dependencies (`sharp`, the S3 presigned-POST helper) live in `src/package.json`. `sam build` installs them for Linux arm64, which is why `src/.npmrc` exists.

## Deploy

Each customer has a folder in `customers/` with a settings file, for example `customers/raasa-bake/settings.json`. Files in its `site/` subfolder, such as a Google verification file, are uploaded to that customer's website only:

| Field | Meaning |
|---|---|
| `customerName` | Lowercase name used in resource names. The stack is `glazed-<customerName>` |
| `customerAdminEmail` | Shop owner, put in the `admins` group on first deploy |
| `superAdminEmail` | Product owner, put in `superadmins` on first deploy |
| `domainName`, `certificateArn` | Optional custom domain and its ACM certificate (us-east-1) |
| `codePrefix` | Start of every cake code, 1 to 5 capital letters, for example `RB` gives `RB-0001`. Set it before the first deploy and never change it |
| `awsProfile`, `region` | Where to deploy |

Deploy the stack and the site:

```
./scripts/deploy.ps1 -Customer raasa-bake
```

The script builds and deploys the stack, writes `site/config.js` from the stack outputs and `src/shared/config.js`, uploads the site and clears the CloudFront cache. To upload only site changes (HTML, CSS, JavaScript), add `-SiteOnly`.

Each deploy also records what was deployed: the version from `package.json`, the git commit, and the date. The admin console shows it at the bottom of every page after sign-in: `Glazed 1.2.0 · Developed by Evalentics Pvt. Ltd`, with an "i" button that shows the commit and deploy time on hover, focus or tap. "+ local changes" after the commit means the deploy included files that were not committed. To release a new version, raise `version` in `package.json` and add it to `CHANGELOG.md`, commit, tag it (`git tag -a v1.2.0`), then deploy.

Do not upload the site with `aws s3 sync --delete`. `catalogue.json` sits in the same folder, is written by the catalogue Lambda and is not in Git.

Check a deployed stack (read-only):

```
./scripts/check-stack.ps1 -Customer raasa-bake
```

It checks public access, bucket policy, versioning, CORS, HTTPS, security headers, API authorisation, IAM roles, log retention and that no keys are in the repository.

## Create an admin

```
./scripts/create-admin.ps1 -Customer raasa-bake -Email owner@example.com
```

Cognito emails a temporary password, valid for 7 days. At first sign-in at `/admin/` the person chooses a new one: at least 12 characters, with an uppercase letter, a lowercase letter and a number. Add `-SuperAdmin` for a product-owner account. The script refuses to touch an account that already exists.

Cognito's built-in email allows about 50 messages a day, which is enough for a few admins.

## Using the admin console

1. Sign in at `https://<domain>/admin/`.
2. Choose an existing category or type the name of a new one, for example `Eggless / Jain | Kids`. Up to 40 characters: letters (also Hindi or Marathi), digits, spaces and `/ | & - ' ( ) , .`. The console shows the link it gets, such as `raasabake.com/#eggless-jain-kids`.
3. Drag photos onto the box or choose them. JPEG, PNG or WebP, up to 10 MB each. Each photo appears as a card with a preview, where you can add an optional cake name, price, price note and description, or remove the photo. Press **Upload** to send them all; each card shows its own progress and any error. A bad price stops the upload before anything is sent.
4. The console says when the photos are live, usually within 30 seconds.
5. To add a cake name, description or price, press **Edit details** on a photo. All fields are optional; the price is in whole rupees with an optional note such as "per kg". Visitors see the name and price under the photo and the full details when they open it, within about 30 seconds.
6. Every cake gets a code such as `RB-0012` once it is live. Use the search box above the photo list to find a photo by code or name, for example when an order arrives on WhatsApp.
7. When a cake cannot be made for now, press **Mark sold out** on its card. Visitors still see it, labelled "Sold out", but without the Order button. **Mark available** brings the button back.
8. Each card shows **Order taps**: how often visitors pressed Order on WhatsApp for that cake, in total and in the last 30 days. Sort by "Most order taps" to see which cakes are popular. Only admins see this. A tap is not a confirmed order.
9. A new category can go under a **parent category** (2 levels, for example "Birthday Cakes › Kids"). The **Categories** tab lists parents and their categories, and can create, rename and remove parents, move a category to another parent, and turn a category into a parent with **Move into a subcategory**. Visitors see a parent as one card on the home page and its categories on the parent's page.
10. To rename a category, choose it in the category filter above the photo list and press **Rename category**. If only the wording changes, it updates within 30 seconds. If the link changes, the photos move to the new folder in about a minute; cake codes, cake pages and old links keep working. Choosing the name of another category merges the two, after a warning with both photo counts. There is no undo button; rename back, or restore files from S3 versions within 30 days.
11. To add many photos with their details at once, use **Import zip**: folders become categories (and parents), and an optional CSV gives names, prices and descriptions. A review shows everything before anything is uploaded, and a results file lists each cake code afterwards. See `samples/bulk-import-sample.zip` and `docs/USER_GUIDE.md`. Every upload is made smaller in the browser first (2,500 pixels on the longest side), so photos up to 50 MB can be chosen.
12. To show some categories first on the home page, for example New Year cakes in December, press **Priority** on them in the Categories tab: priority 1 to 4 shows first (1 at the top), 5 is normal (A to Z). A priority can apply only during fixed dates or dates that repeat every year. **Home page order today** shows the result.
13. Search engines (super admins): the Branding tab's **Search engines** section sets the home page title and description Google shows, the area served and the Google Business Profile link. The site writes `robots.txt`, `sitemap.xml` and schema.org data by itself. See `docs/SEO-SETUP.md` for Google Search Console and the Business Profile.
14. To delete, press Delete on a photo and confirm. A category disappears when its last photo is deleted. A deleted photo can be restored from S3 versioning for 30 days.

Photos can also be uploaded in the S3 console to `originals/<category>/<id>.<ext>` (id: 6 to 40 lowercase letters or digits). Files that do not follow this pattern are ignored.

## Custom domain

DNS is managed outside AWS, so these steps are manual. See `docs/ADD-A-CUSTOMER.md` for the commands.

1. Request an ACM certificate in `us-east-1` for the domain and `www.<domain>`, with DNS validation.
2. Add the two validation CNAME records at the DNS provider and wait for `ISSUED`.
3. Put `domainName` and `certificateArn` in the customer file and deploy.
4. Point `www` (CNAME) and the bare domain (ALIAS or ANAME) at the `CloudFrontDomain` stack output.

## Remove a stack

The bucket is kept when the stack is deleted, so photos are not lost by accident.

```
aws cloudformation delete-stack --stack-name glazed-<customer> --region us-east-1 --profile AdministratorAccess-897768184156
```

If the customer is leaving for good, empty and delete the bucket afterwards. Versioning is on, so delete old versions too (S3 console: Empty bucket). Remove the DNS records and the ACM certificate as well.

## Project layout

```
template.yaml           SAM template: bucket, CloudFront, Cognito, API, SQS, Lambdas
customers/              one folder per customer: settings.json, and site/ for files only its website gets
src/functions/          one folder per Lambda (presign, photos, categories, build-catalogue, orders, branding, users)
src/shared/             shared logic; config.js holds every limit and setting
site/                   public site (index.html, app.js, styles.css); branding.js applies branding.json
site/admin/             admin console; bulk.js and admin-import.js are the zip import; vendor/ holds the Cognito sign-in library
scripts/                deploy.ps1, create-admin.ps1, check-stack.ps1, branding-seed.js, make-sample-zip.js
samples/                sample zip for Import zip, with its README
docs/                   architecture, API and customer guides
tests/                  unit tests (node --test)
```

## Branding and users (super admins)

Super admins see two more tabs in the admin console:

- **Branding** (`/admin/#branding`): business name, tagline, logo, favicon, hero image and text, four colours, heading and body fonts, contact details and footer text. A live preview shows the result while you edit. The editor warns when text or links have a contrast below 4.5:1, but you can still save. **Reset to defaults** loads the product look into the form; nothing changes until you press **Save**. Visitors see a saved change within about a minute.
- **Users** (`/admin/#users`): add an admin by email (Cognito sends the invitation), disable, enable or delete admins. Super admin accounts are shown but can only be changed in the Cognito console or created with `scripts/create-admin.ps1 -SuperAdmin`.

Admins do not see these tabs, and the API refuses them with 403.

The first `branding.json` of a customer comes from the product defaults plus the `branding` section of `customers/<name>/settings.json`, written once by `deploy.ps1`. After that the editor is the only place to change it.