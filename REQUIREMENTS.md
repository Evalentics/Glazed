# Glazed: Requirements

Status: Draft v0.1

## 1. Purpose

A lightweight web application that shows cake photos grouped by category. Photos are stored in Amazon S3. Visitors browse a static catalogue. Admin users sign in to upload, organise and delete photos through an admin console.

The same product is sold to multiple customers. Each customer gets its own deployment (its own stack, bucket, user pool and URL). The super admin customizes the look of each customer's portal (logo, colours, texts) without code changes.

## 2. Scope

### In scope
- Public catalogue site (static, read-only).
- Admin console (login, upload, list, delete, create category).
- Automatic catalogue and thumbnail regeneration when photos change.
- Infrastructure as code and a one-command deployment.

### Out of scope (v1)
- Online ordering, payments, shopping cart.
- Customer accounts, comments, likes.
- Route 53 hosting. A custom domain is optional per customer: the ACM certificate is requested by hand, DNS is managed outside AWS, and the template takes `DomainName` and `CertificateArn` parameters (Raasa Bake uses `raasabake.com`).
- Photo editing, watermarking, multi-language.

## 3. Users

| Role | Description | Access |
|---|---|---|
| Visitor | Anonymous public user | View catalogue only |
| Admin | Customer shop owner or staff, created manually | Visitor access plus photo management in the admin console |
| Super admin | Product owner (Evalentics) | Everything an admin can do, plus branding and portal settings, and managing admin users |

Initial users:
- Super admin: `admin@evalentics.com`
- Customer admin (first customer): `sales@evalentics.com`

## 4. Assumptions

- One AWS account (`897768184156`) and one region (`us-east-1`). Access is through the SSO CLI profile `AdministratorAccess-897768184156`. All AWS commands and scripts must pass `--profile` explicitly. No static access keys are used.
- Fewer than 5 admins, fewer than 50 categories, fewer than 5,000 photos.
- Traffic is low (under 10,000 page views a month).
- Deployment tooling: AWS CLI configured on the developer machine with permissions to create the stack.
- Runtime: Node.js 22 (Node.js 20 is deprecated on Lambda). Infrastructure: AWS SAM (CloudFormation). Front end: plain HTML, CSS and JavaScript, no framework and no build bundler.

## 5. Functional Requirements

### 5.1 Public catalogue
- FR-1: The home page lists all categories, each with a cover image (first photo) and a photo count.
- FR-2: Selecting a category shows its photos in a responsive grid of thumbnails.
- FR-3: Thumbnails load lazily. Selecting one opens a lightbox with the full image, with next, previous and close controls (keyboard arrows and Esc supported).
- FR-4: The catalogue is rendered client-side from a static `catalogue.json`. No API call is needed to browse.
- FR-5: Category is deep-linkable using the URL hash (for example `/#wedding`).
- FR-6: Empty categories are hidden from the public site.

### 5.2 Admin authentication
- FR-7: The admin console is at `/admin/` and requires sign-in with email and password through Amazon Cognito.
- FR-8: Self-signup is disabled. Admins are created by the owner through the Cognito console or a documented CLI command.
- FR-9: Only users in the Cognito groups `admins` or `superadmins` can call photo APIs. Only `superadmins` can call branding and user-management APIs. Other requests return 403. Super admins are implicitly allowed everything an admin can do.
- FR-10: First sign-in with a temporary password forces a password change.
- FR-11: Sessions use Cognito tokens. The admin UI signs out when the refresh token expires.

### 5.3 Admin photo management
- FR-12: An admin can select an existing category or create a new one by typing its display name (FR-43). The category's folder, used in storage and links, is 2 to 30 lowercase letters, digits and hyphens, made from the display name automatically.
- FR-13: An admin can upload one or many photos at once (drag and drop or file picker), with per-file progress and error display.
- FR-14: Accepted types: JPEG, PNG, WebP. Maximum 10 MB per file as stored. Other files are rejected in the browser and again on the server. Since FR-49, the console accepts photos up to 50 MB and shrinks them below the limit before sending.
- FR-15: Uploads go directly from the browser to S3 using presigned URLs. Files do not pass through Lambda.
- FR-16: The admin console lists photos per category with thumbnails.
- FR-17: An admin can delete a photo after a confirmation prompt. Deleting removes the original and its thumbnail.
- FR-18: Categories cannot be deleted directly. A category disappears automatically once its last photo is deleted. There is no "delete category" action.
- FR-19: Uploaded file names are replaced with a generated unique ID, keeping the extension, to avoid collisions and unsafe names.

### 5.4 Catalogue regeneration
- FR-20: Any object created or deleted under `originals/` triggers a Lambda that regenerates thumbnails for new photos and rewrites `catalogue.json`.
- FR-21: Thumbnails are WebP, 400 px wide, aspect ratio preserved. A larger display version (1600 px wide, WebP) is also generated for the lightbox.
- FR-22: After `catalogue.json` is written, the CloudFront cache entry for it is invalidated.
- FR-23: Regeneration is idempotent. Running it twice gives the same result. Concurrent runs must not corrupt `catalogue.json` (reserved concurrency of 1 on the function).
- FR-24: The admin console shows the new photo within 30 seconds of upload (polling the catalogue until the new photo appears).

### 5.5 Branding and portal customization (super admin only)
- FR-25: The super admin console section `/admin/#branding` lets the super admin edit these settings per deployment:
  - business name and tagline
  - logo image (PNG, JPEG, WebP or SVG, max 1 MB) and favicon
  - primary, secondary, background and text colours (hex values)
  - heading and body font, chosen from a fixed list of web-safe or self-hosted fonts
  - hero or banner text and optional hero image
  - contact details (phone, email, WhatsApp number, address) shown in the footer
  - footer text
- FR-26: Settings are stored in `branding.json` in S3 (logo and images under `branding/`). The public site reads `branding.json` at load and applies colours through CSS variables, so no rebuild or redeploy is needed.
- FR-27: The editor shows a live preview before saving. Saving validates every value (hex format, length limits, allowed file types). Invalid input is rejected with a message.
- FR-28: Saving invalidates the CloudFront cache for `branding.json`, so changes are visible within about a minute.
- FR-29: A "reset to defaults" action restores the default theme.
- FR-30: Colour contrast between text and background is checked on save. A warning is shown if the ratio is below 4.5:1, and the super admin can still save.
- FR-31: The super admin can create, disable and delete admin users (Cognito) from the console. Super admin accounts can only be created through the Cognito console or CLI.
- FR-32: Branding applies to both the public site and the admin console header.
- FR-33: Defaults ship with the product, so a new customer deployment works before any customization.

### 5.6 Cake details (admins)
- FR-34: An admin can give each photo an optional cake name (up to 60 characters), description (up to 1,000, line breaks kept, with a character counter in the admin console), price in whole Indian rupees (1 to 10,00,000) and short price note (up to 20, for example "per kg" or "onwards"; only with a price). Clearing every field removes the details. Details can be entered for each photo before it is uploaded, or later from the photo list, and are validated on the server.
- FR-35: The public category grid shows the name and price under each thumbnail, and the lightbox shows name, price and description. Prices use Indian grouping, for example "₹1,25,000". Photos without details look as before.
- FR-36: A photo's name is used as its alt text when it has one. Deleting a photo deletes its details. Changed details appear on the public site within about 30 seconds, through the same catalogue rebuild as uploads.

### 5.7 Cake codes and WhatsApp orders
- FR-37: Every cake (photo) gets a unique code made of the customer's prefix and a number, for example `RB-0012`. The prefix is set once per stack (`CodePrefix`, 1 to 5 capital letters). Codes are assigned automatically, oldest photo first, by the catalogue builder only, so two photos can never share a code. A code never changes and is never reused after its photo is deleted. Codes are shown under each thumbnail, in the lightbox, on the cake's page and in the admin console, where admins can find a photo by code or name.
- FR-38: Every cake has its own page at `/cake/<code>/` with its photo, name, price, code and description, and Open Graph tags (title, description and a 600 px JPEG preview image) so WhatsApp and other apps show the cake when the link is shared. Pages are written, updated and deleted with the catalogue. Colours, logo and the order button come from `branding.json` in the browser.
- FR-39: Visitors can tap "Order on WhatsApp" in the lightbox or on the cake page. It opens a chat with the shop's WhatsApp number from `branding.json` (per customer, editable by the super admin), with a message naming the cake, its code and its link. The price is not included. Without a WhatsApp number the button is hidden.
- FR-40: Visitors can share a cake's link with the phone's share menu, or copy it where there is none.
- FR-41: An admin can mark a cake sold out, and available again, with one click on its photo card or in its details form. A sold-out cake keeps its photo, page and Share button, shows "Sold out", and has no Order button. Only the sold-out flag changes; the cake's other details are kept.
- FR-42: Each press of "Order on WhatsApp" is counted per cake, at most once per cake per browser visit. Admins see the total and the last 30 days on each photo card and can sort by it. Counts are never shown on the public site, no personal data is stored, and taps older than about 400 days are removed. A tap is not a confirmed order. The public counting endpoint accepts only existing codes and is rate-limited.

### 5.8 Category names and renames (all admins)
- FR-43: Every category has a display name that admins type and visitors see, up to 40 characters: letters of any script (including Hindi and Marathi), digits, spaces and `/ | & - ' ( ) , .`, with at least 2 letters or digits. Its folder is made automatically: lowercase, `&` as "and", accents and apostrophes removed, other signs as one hyphen, cut to 30 characters at a word; a name with no Latin letters or digits gets `category-N`. The console shows the resulting link before saving. Categories never named show a name made from the folder, for example "Birthday cakes".
- FR-44: An admin can rename a category. When only the wording changes and the folder stays the same, nothing moves. When the folder changes, every file of its photos (original, thumbnail, display and share images, details) moves to the new folder, while cake codes, cake pages, details and first upload times stay the same. The move is done by the catalogue builder, one rename at a time; during it, uploads, detail changes, sold-out changes and deletes in that category are refused with a message. Old files stay recoverable for 30 days through S3 versioning; there is no undo button.
- FR-45: Renaming a category to the name of an existing one merges them, after a warning showing both photo counts. Photos with the same id in both categories block the merge. Old category links redirect to the new category forever, including after several renames; a folder that is in use again is never redirected.

### 5.9 Parent categories and subcategories (all admins)
- FR-46: Categories have at most 2 levels: a parent category holds subcategories only, never photos, and a subcategory cannot hold subcategories. A parent has a display name and a link made by the FR-43 rules. A subcategory's folder is made from the parent and child names together, for example `birthday-cakes-kids` for "Birthday Cakes › Kids". A parent and a category never share a name or link. Parents are stored in `data/categories.json`; there is no database.
- FR-47: The home page shows parents and categories without a parent as one alphabetical list of cards. A parent's page (`/#<link>`) shows one card per subcategory, alphabetical. A subcategory's page links back to its parent, and cake pages show the path "Parent › Child". A parent is shown only when one of its subcategories holds photos. In the admin Categories tab, any admin can create a parent, rename it (its subcategories move with it), remove it (its subcategories become top-level categories named "Parent / Child"; no photos are deleted), and move a category under a parent, to another parent or to the top level. A new category can be given a parent when uploading.
- FR-48: "Move into a subcategory" turns a top-level category that holds photos into a parent with the same name and link, and moves its photos into a new subcategory (suggested name "Classic"). Every move keeps cake codes, cake pages and details, follows FR-44 (one change at a time, other changes refused while files move) and leaves redirects from the old links, including a renamed parent's link.

### 5.10 Photo shrinking and zip import (all admins)
- FR-49: Before any upload, the console shrinks each photo so its longest side is at most 2,500 pixels, turning it the right way up from its camera data. JPEG stays JPEG; PNG and WebP become WebP (JPEG on browsers that cannot write WebP). Photos already small enough and within 10 MB are sent unchanged. The console accepts photos up to 50 MB. HEIC is not supported. The settings are in `src/shared/config.js` (`shrink`).
- FR-50: An admin can import a zip of photos from the Import zip tab. Folders are display names: a top folder with photos is a category; a top folder with subfolders is a parent and its subfolders are its categories (FR-46). A folder holds either photos or subfolders; deeper levels, loose photos and HEIC files are reported and skipped. One outer folder, as made by zipping a folder, is allowed. `__MACOSX`, `._*`, `.DS_Store`, `Thumbs.db` and `desktop.ini` are skipped silently. Existing parents and categories are matched by name and never renamed. An optional CSV at the top of the zip gives each photo's details with the columns `file, name, price, price_note, description, sold_out`; `file` is the path inside the zip, or the file name when it is used only once. The CSV must be UTF-8; a CSV in another encoding stops the import with advice. A "Download CSV template" button gives a ready file. Limits: 2 GB and 1,000 photos per zip; phones get a warning above 500 MB. The zip is read in the browser and never uploaded as a whole.
- FR-51: Each upload keeps the photo's original file name privately in its details file; it is never shown on the website. Before an import, photos with the same file name as one already in the same category are counted as already uploaded, and are skipped unless the admin unticks the option.
- FR-52: Before importing, a review shows each category with its photo count and whether it is new, the new parents, every problem, and how many photos get details from the CSV. Nothing is uploaded until the admin confirms. During the import the console shows progress and can stop; afterwards it offers "Retry failed" and a results CSV listing every file in the zip with its category, cake code, status and any message. Cells that a spreadsheet would run as formulas are escaped.

### 5.11 Category priority (all admins)
- FR-53: Every card on the home page (parents and categories without a parent) has a priority from 1 to 5; 5 (normal) is the default. Cards with priority 1 to 4 are shown first, 1 at the top; the rest follow A to Z; equal priorities are sorted A to Z. A priority can apply only during a period: fixed dates (for example 15 Dec 2026 to 5 Jan 2027), or day and month that repeat every year (15 Dec to 5 Jan, which crosses New Year; 29 Feb counts as 28 Feb in other years). Outside its period a card counts as 5. Periods follow the shop's time zone (`timeZone` in the customer file, default Asia/Kolkata) and switch at its midnight without any server job, because the visitor's browser sorts the cards.
- FR-54: Subcategories on a parent's page follow the same rule. Any admin can set, change or reset a priority in the Categories tab, which also shows the home page order as visitors see it today. A priority stays with its category through renames and moves; when two categories merge, the higher priority is kept; removing a parent removes its own priority, and its subcategories keep theirs.

### 5.12 Search engines
- FR-55: The home page HTML carries, without needing JavaScript, a title, a description, a canonical link, link-preview tags and schema.org `Bakery` data with the business name, address (with PIN code), phone (the Phone setting, or the WhatsApp number), email, logo, area served and Google Business Profile link. Title and description come from the Branding tab's Search engines section (up to 70 and 160 characters); when empty, from the business name, tagline and area. The catalogue builder writes them between `<!-- seo:start -->` and `<!-- seo:end -->` in `site/index.html` whenever branding changes, photos change, or after a deploy.
- FR-56: `robots.txt` lets search engines crawl everything except `/admin/` and names the sitemap. `sitemap.xml` lists the home page and every cake page. Both are written by the catalogue builder only when their content changes.
- FR-57: Every cake page with a price carries schema.org `Product` data: name, code, image, description, category, and an offer in INR that is in stock, or out of stock when the cake is sold out. Cakes without a price carry none, because search engines require a price for product results. Category pages (links with `#`) are not covered yet; see `docs/SEO-SETUP.md`.

## 6. Non-Functional Requirements

- NFR-1 Performance: The home page loads in under 2 seconds on a 4G connection. Thumbnails are at most 60 KB each on average.
- NFR-2 Availability: Relies on S3 and CloudFront service levels. No servers to manage.
- NFR-3 Security:
  - S3 bucket is private, with all public access blocked. Only CloudFront (Origin Access Control) can read.
  - Admin APIs validate the JWT and the `admins` group.
  - The presign Lambda enforces category name, content type and size limits (using `content-length-range` on a presigned POST).
  - CORS is limited to the CloudFront domain.
  - IAM roles are least-privilege, one per Lambda.
  - No secrets in the repository. Configuration is through environment variables and stack outputs.
  - Security headers on CloudFront (HSTS, `X-Content-Type-Options`, a restrictive Content-Security-Policy).
- NFR-4 Cost: Stays under USD 5 a month at the assumed volume.
- NFR-5 Maintainability: Small, readable code. Lint with ESLint. Unit tests for pure logic.
- NFR-6 Browser support: Latest two versions of Chrome, Edge, Firefox and Safari, and mobile browsers.
- NFR-7 Accessibility: Alt text on images (category name plus index), keyboard navigable lightbox, adequate colour contrast.
- NFR-8 Observability: Lambda logs go to CloudWatch with 14-day retention. Errors are logged with the object key.

- NFR-9 Extensibility: Each Lambda does one job. Shared logic (validation, S3 keys, auth checks) lives in `src/shared/`. Adding a feature means adding a new function folder and a template entry, not editing existing functions. Settings such as limits, allowed file types, image sizes and the category pattern are in one config file (`src/shared/config.js`), not scattered through the code.
- NFR-10 Simplicity: Plain JavaScript, no front-end framework, no build bundler for the site, and no database. Prefer the simplest approach that meets the requirement. No abstractions for needs that do not exist yet.
- NFR-11 Code comments: Every file starts with a short comment saying what it is for. Every function has a one or two line comment saying what it does, its inputs and what it returns. Comments explain why, in plain language a new developer can follow. Non-obvious AWS settings in `template.yaml` carry a comment.
- NFR-12 Documentation: Kept in the repo and updated in the same commit as the change (see section 12).
- NFR-13 Task tracking: `TASKS.md` lists every task per milestone with a status. It is updated as work progresses, and each milestone ends with a commit that ticks off its tasks.
- NFR-14 Data safety: S3 versioning is on for the bucket, so accidental deletes of photos or branding can be undone.
- NFR-15 Batching: Many uploads in a short time must not cause one catalogue rebuild per photo. The rebuild Lambda is triggered through an SQS queue with a 5-second batching window, so a bulk upload leads to a few rebuilds rather than one per photo.
## 7. Architecture

```
Visitor ──► CloudFront ──► S3 (private bucket)
                              ├─ site/            static HTML, CSS, JS, catalogue.json
                              ├─ originals/<category>/<id>.<ext>
                              ├─ display/<category>/<id>.webp
                              ├─ thumbs/<category>/<id>.webp
                              └─ meta/<category>/<id>.json   name, description, price, original file name (not public)

Admin ──► Cognito (login) ──► JWT
Admin ──► API Gateway (HTTP API, JWT authorizer)
            ├─ POST   /upload-url   -> Lambda: presign
            ├─ GET    /photos       -> Lambda: list
            └─ DELETE /photos       -> Lambda: delete
Admin ──► S3 (presigned POST)  ──► S3 event ──► Lambda: build-catalogue
                                                 ├─ create thumbs and display images (sharp)
                                                 ├─ write catalogue.json
                                                 └─ invalidate CloudFront
```

### Key decisions
| Decision | Choice | Reason |
|---|---|---|
| Hosting | S3 + CloudFront | Cheap, static, no servers |
| Backend | HTTP API + Lambda | Pay per use, small surface |
| Auth | Cognito User Pool, groups `admins` and `superadmins` | Managed, no custom password handling |
| Multi-customer | One stack per customer, parameterised by `CustomerName` | Data isolation, simple code, per-customer cost and removal. No tenant logic in the app |
| Branding | `branding.json` read by the static site, CSS variables | Change look without redeploy |
| Upload | Presigned POST | Bypasses Lambda size limit, enforces size and type |
| Catalogue | Pre-built `catalogue.json` | Fast browsing, no read API |
| IaC | AWS SAM | Simple Lambda packaging and local build |
| Image processing | `sharp` in Lambda (arm64) | Fast, well supported |

### Data model
`catalogue.json`:
```json
{
  "generatedAt": "2025-01-01T10:00:00Z",
  "categories": [
    {
      "name": "wedding",
      "count": 2,
      "photos": [
        { "id": "a1b2c3", "thumb": "thumbs/wedding/a1b2c3.webp",
          "display": "display/wedding/a1b2c3.webp", "uploadedAt": "...",
          "name": "Chocolate truffle cake", "description": "Serves 8 to 10.",
          "price": 1250, "priceNote": "per kg" },
        { "id": "d4e5f6", "thumb": "thumbs/wedding/d4e5f6.webp",
          "display": "display/wedding/d4e5f6.webp", "uploadedAt": "..." }
      ]
    }
  ]
}
```
`name`, `description`, `price` and `priceNote` appear only when set (FR-34). They come from `meta/<category>/<id>.json`, one file per photo, so two admins editing different photos never overwrite each other.

S3 is the source of truth. There is no database. `catalogue.json` is rebuilt from the bucket listing.

### API contract
All admin routes need `Authorization: Bearer <id token>`.

| Method and path | Request | Response |
|---|---|---|
| `POST /upload-url` | `{ category, contentType, fileSize }` | `{ url, fields, key }` (presigned POST) |
| `GET /photos?category=x&names=1` | none | `{ photos: [{ id, category, thumbUrl, uploadedAt, originalName? }] }`; `names=1` (one category only) adds the stored file names |
| `DELETE /photos` | `{ category, id }` | `204` |
| `PUT /photos/meta` | `{ category, id, name, description, price, priceNote, soldOut, originalName? }` | `{ details }` with the saved, cleaned fields; a stored `originalName` is kept when none is sent |
| `PATCH /photos/meta` | `{ category, id, soldOut }` | `{ details }`; other details are kept |
| `GET /order-stats` | none | `{ counts: { "<code>": { total, recent } }, recentDays }` |
| `GET /categories` | none | `{ categories: [{ folder, name, parent, photos, priority }], parents: [{ link, name, children, priority }], renaming }` |
| `GET /categories/suggest?name=&current=&parent=&parentName=&kind=` | none | `{ name, folder, exists, photos, title, usedBy }`; `kind=parent` checks a parent name; `parentName` is a parent that does not exist yet |
| `PUT /categories` | `{ folder, name, parent?, merge? }` | `200` saved, `202` move queued, `409` merge needs confirming, a parent's name, or another change is running |
| `POST /categories/nest` | `{ folder, child }` | `202` move queued; the category becomes a parent with one subcategory |
| `PUT /categories/priority` | `{ target, level, from?, until?, yearly? }` | `200`; level 5 removes the priority (FR-53) |
| `POST /parents` | `{ name }` | `200 { link, name }` |
| `PUT /parents` | `{ link, name }` | `200` or `202` when subcategories move |
| `DELETE /parents` | `{ link }` | `200` or `202`; subcategories become top-level, no photos are deleted |

Public, no sign-in:

| Method and path | Request | Response |
|---|---|---|
| `POST /order-tap` | `{ code }` as `text/plain` | `204`, also for unknown codes |

Super admin only:

| Method and path | Request | Response |
|---|---|---|
| `GET /branding` | none | `{ branding, defaults, fonts }`: the current `branding.json`, the product defaults for "reset to defaults" (FR-29) and the font choices |
| `PUT /branding` | branding object | `204` |
| `POST /branding/asset-url` | `{ kind: "logo"|"favicon"|"hero", contentType, fileSize }` | presigned POST |
| `GET /users` | none | `{ users: [{ email, group, enabled }] }` |
| `POST /users` | `{ email }` (creates an `admins` user with a temporary password email) | `201` |
| `PATCH /users` | `{ email, enabled }` | `204` |
| `DELETE /users` | `{ email }` | `204` |

`branding.json`:
```json
{
  "businessName": "Sweet Crumbs", "tagline": "Custom cakes",
  "logo": "branding/logo.png", "favicon": "branding/favicon.png",
  "colors": { "primary": "#c2185b", "secondary": "#f8bbd0", "background": "#ffffff", "text": "#222222" },
  "fonts": { "heading": "Georgia", "body": "System" },
  "hero": { "title": "", "image": "" },
  "contact": { "phone": "", "email": "", "whatsapp": "", "address": "" },
  "footer": ""
}
```

Errors use `{ "error": "<message>" }` with 400 (validation), 401, 403, 500.

## 8. Repository Layout

```
glazed/
├─ REQUIREMENTS.md
├─ TASKS.md                       # task tracker per milestone
├─ docs/                          # ARCHITECTURE, API, ADD-A-CUSTOMER, EXTENDING
├─ README.md
├─ template.yaml                  # SAM template
├─ package.json
├─ src/
│  ├─ functions/
│  │  ├─ presign/
│  │  ├─ photos/                  # list and delete
│  │  ├─ categories/              # names, renames, parents (FR-43 to FR-48)
│  │  └─ build-catalogue/
│  └─ shared/                     # validation, S3 key helpers
├─ site/
│  ├─ index.html, styles.css, app.js
│  ├─ config.js                   # generated at deploy (API URL, Cognito IDs)
│  └─ admin/ index.html, admin.js
├─ scripts/
│  ├─ deploy.ps1                  # sam build/deploy, sync site, write config.js
│  └─ create-admin.ps1
└─ tests/
```

## 9. Delivery Plan and Acceptance Criteria

| Milestone | Deliverable | Acceptance |
|---|---|---|
| M1 Infra | SAM template: bucket, CloudFront, Cognito, API, Lambdas | `sam deploy` succeeds, empty site loads over HTTPS |
| M2 Catalogue builder | `build-catalogue` Lambda and unit tests | Placing a file in `originals/` produces thumb, display and updated `catalogue.json` |
| M3 Public site | Home, category grid, lightbox | FR-1 to FR-6 verified against sample data |
| M4 Admin APIs | presign, list, delete | Non-admin gets 403. Oversized or wrong-type uploads are rejected |
| M5 Admin UI | Login, upload, list, delete | FR-7 to FR-19, FR-24 verified end to end |
| M5b Branding and users | `branding` and `users` Lambdas, super admin UI, themed public site | FR-25 to FR-33 verified. Admin gets 403 on branding and user APIs |
| M6 Hardening and docs | Security headers, README, deploy script | NFR-3 checklist passes. A new developer can deploy from the README |
| M7 Cake details | Name, description and price per photo: API, catalogue, admin form, public grid and lightbox | FR-34 to FR-36 verified on the live stack |
| M8 Codes and WhatsApp orders | Cake codes, cake pages with link previews, Order on WhatsApp, Share, code search | FR-37 to FR-40 verified on the live stack |
| M9 Sold out and order taps | Sold-out toggle, order tap counter (`orders` Lambda), admin counts and sort | FR-41 and FR-42 verified on the live stack |
| M10 Category names and renames | Display names, folder rules, rename and merge with file moves, redirects | FR-43 to FR-45 verified on the live stack |
| M11 Parent categories and subcategories | `categories` Lambda, parents in `data/categories.json`, parent pages, Categories tab | FR-46 to FR-48 verified on the live stack |
| M12 Photo shrinking and zip import | Shrinking in the browser, Import zip tab, CSV details, duplicate check, results file, sample zip | FR-49 to FR-52 verified on the live stack |
| M13 Category priority | Priority 1 to 5 with fixed or yearly periods, Priority dialog, home page order list, public sorting | FR-53 and FR-54 verified on the live stack |
| M14 Search engines (step 1) | Home page search tags from Branding, Bakery and Product data, robots.txt, sitemap.xml, setup guide | FR-55 to FR-57 verified on the live stack |

### Definition of done
- All FRs in scope pass manual end-to-end checks on a deployed stack.
- Unit tests pass for validation, key parsing and catalogue building.
- No public S3 access, confirmed by the bucket policy and Block Public Access settings.
- README documents prerequisites, deployment, creating an admin and removing the stack.

## 10. Future (not in v1)
- Custom domain with ACM and Route 53.
- Photo reordering and cover selection.

## 11. Decisions and Open Questions

Open questions: none.

Resolved:
- FR-24 stays at 30 seconds and the 5-second batching window stays (decided after M9). Measured photos reach the console in about 20 to 30 seconds, which is borderline but accepted. Turning batching off would save at most about 5 seconds, because most of the delay is AWS delivering the S3 event before the rebuild starts, and it would cause many more rebuilds and cache clears on bulk uploads.
- Batching window lowered from 30 to 5 seconds (NFR-15). Measured on the live stack: with 30 seconds a new photo reached the admin console after about 48 seconds, and with 10 seconds after 20 to 29 seconds, which breaks or nearly breaks FR-24 (30 seconds). Rebuilds only process new photos and never overlap, so extra runs from a bulk upload are cheap.
- Deployment model: one stack per customer (accepted).
- First customer: Raasa Bake. `CustomerName` parameter value is `raasa-bake`. Stack name `glazed-raasa-bake`. Resource names derive from it, with the account ID appended where global uniqueness is needed (for example the S3 bucket `glazed-raasa-bake-897768184156`). Default business name in `branding.json` is "Raasa Bake".
- Categories cannot be deleted. They disappear when empty (FR-18).
- Branding is customizable per customer by the super admin (5.5).
- First users: super admin `admin@evalentics.com`, customer admin `sales@evalentics.com`.
- AWS account `897768184156`, region `us-east-1`, SSO profile `AdministratorAccess-897768184156`.

## 12. Documentation and Task Tracking

| File | Content |
|---|---|
| `README.md` | What Glazed is, prerequisites, quick start, deploy, create an admin, remove a stack |
| `docs/ARCHITECTURE.md` | Diagram, S3 layout, data flow, why each AWS service is used |
| `docs/API.md` | Every endpoint with request, response and error examples |
| `docs/ADD-A-CUSTOMER.md` | Step list to deploy Glazed for a new customer |
| `docs/EXTENDING.md` | How to add an endpoint, a branding setting or a setting in `config.js` |
| `TASKS.md` | Task checklist per milestone with status: `[ ]` to do, `[~]` in progress, `[x]` done |

Rules:
- A change that alters behaviour updates the matching doc in the same commit.
- Commit messages are short and say what changed, for example `feat(photos): add delete endpoint`.
- Each milestone is done only when its tasks in `TASKS.md` are ticked and its acceptance criteria in section 9 pass.