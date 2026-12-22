# Changelog

All notable changes to Glazed. Versions follow [Semantic Versioning](https://semver.org/).

## [1.4.0] - 2026-12-22

Search engines (M14, step 1). Verified on the Raasa Bake stack: unit tests 112/112, live check `seo.js` 6/6, stack checks passed. Google Search Console is verified and the sitemap submitted.

### Added
- Search engines (M14, FR-55 to FR-57): the home page has a real title, description, canonical link, link-preview tags and schema.org Bakery data (address, PIN code, phone, area, Google Business Profile) without needing JavaScript; cake pages with a price carry schema.org Product data with price in INR and stock; `robots.txt` and `sitemap.xml`.
- Branding tab: **Search engines** section (title, description, area served, Google Business Profile link).
- `docs/SEO-SETUP.md`: Google Search Console and Business Profile setup. Live check `tests/e2e/seo.js`.

### Changed
- The catalogue builder also runs when branding is saved and after each deploy, to keep the search tags current.
- Customer settings moved to a folder per customer: `customers/<name>/settings.json`. Files in `customers/<name>/site/` (for example a Google verification file) are uploaded to that customer's site only. The scripts still read the old `customers/<name>.json`.

## [1.3.0] - 2026-12-22

Category priority (M13). Verified on the Raasa Bake stack: unit tests 104/104, live test `category-priority.js` 23/23. Existing data needs no change.

### Added
- Priority 1 to 5 for categories and parents (FR-53, FR-54): priority 1 to 4 shows first on the home page, 1 at the top; the rest A to Z. Optional period with fixed dates or dates that repeat every year (also across New Year). Subcategories follow the same rule on their parent's page.
- Admin Categories tab: **Priority** dialog, priority badges, and **Home page order today**.
- `PUT /categories/priority`; `priority` in `GET /categories` and `catalogue.json`; `site/priority.js`.
- `timeZone` in the customer file (default Asia/Kolkata) and in `config.js`.
- Live test `tests/e2e/category-priority.js`.

## [1.2.0] - 2026-12-21

### Added
- The admin console shows the deployed version and "Developed by Evalentics Pvt. Ltd" at the bottom of every page after sign-in. An "i" button shows the git commit and deploy time on hover, keyboard focus or tap; Esc hides them. `scripts/deploy.ps1` writes them into `config.js` from `package.json` and git.

## [1.1.0] - 2026-12-21

Parent categories and subcategories (M11), photo shrinking and zip import (M12). Verified on the Raasa Bake stack: unit tests 94/94, live tests `subcategories.js` 34/34 and `bulk-import.js` 29/29. Existing data needs no change; `data/categories.json` from v1.0 is read as it is.

### Added
- Parent categories and subcategories, 2 levels (FR-46 to FR-48). The home page shows parents and ungrouped categories A to Z; a parent page shows its subcategories A to Z; subcategories link back to their parent; cake pages show "Parent › Child".
- Admin **Categories** tab: create, rename and remove parents, move a category under a parent, and "Move into a subcategory". The upload form can put a new category under a new or existing parent.
- New `categories` Lambda with `GET /categories`, `POST /categories/nest`, `POST /parents`, `PUT /parents` and `DELETE /parents`.
- Live test `tests/e2e/subcategories.js`.
- Photos are made smaller in the browser before every upload, to at most 2,500 pixels on the longest side (FR-49). Photos up to 50 MB can be chosen.
- **Import zip** tab (FR-50 to FR-52): category folders and an optional CSV of details, read in the browser with no extra library; review before upload; duplicate check by original file name; Stop and Retry failed; results CSV with cake codes; CSV template. Sample `samples/bulk-import-sample.zip`.
- The original file name of each upload is kept privately (`originalName` in the details file, `GET /photos?names=1`).
- Live test `tests/e2e/bulk-import.js`.

### Changed
- `GET /categories/suggest` and `PUT /categories` moved from the `photos` Lambda to the `categories` Lambda, with `parent` and `kind` options.
- A waiting change in `data/categories.json` can move several folders at once. The v1.0 format is still read.
- The admin console reads category names from `GET /categories` instead of `catalogue.json`.
- The Categories tab reloads its list each time it opens, after a photo is deleted, and after a refused change, so it never offers to move a category whose photos were just deleted. That case now says so instead of "Category not found".

## [1.0.0] - 2026-12-21

First release. Live for the first customer, Raasa Bake, at https://raasabake.com.

### Platform
- One AWS stack per customer from one SAM template: private versioned S3 bucket, CloudFront with HTTPS and an optional custom domain, Cognito sign-in, HTTP API with a JWT authorizer, SQS-triggered catalogue builder, six single-purpose Lambdas (Node.js 22, arm64).
- `scripts/deploy.ps1` (one-command deploy), `scripts/create-admin.ps1`, `scripts/check-stack.ps1` (24 read-only security and operations checks).
- Strict Content-Security-Policy, HSTS and other security headers; S3 readable only through CloudFront; least-privilege IAM role per Lambda; 14-day logs.

### Public catalogue
- Home page with category cards, category grid with lazy loading, keyboard-friendly lightbox with swipe, deep links (`/#category`).
- Per-customer branding from `branding.json`: logo, favicon, colours, fonts, tagline, hero, contact details, footer.
- Cake name, price and code under each photo; description in the lightbox.
- A page per cake (`/cake/<code>/`) with link-preview tags and a 600 px JPEG, so WhatsApp shows the cake.
- **Order on WhatsApp** with a ready message (cake name, code, link; no price) to the shop's number; **Share** through the phone's share menu or by copying the link.
- "Sold out" label; no Order button for sold-out cakes.

### Admin console (`/admin/`)
- Sign-in with forced password change; sessions refresh for 30 days.
- Bulk upload with previews, per-photo progress, and optional name, price, price note and description per photo before uploading.
- Photo list with edit details, one-click sold out, delete with confirmation, search by code or name, sort by order taps.
- Cake codes such as `RB-0012`: automatic, permanent, never reused.
- Order tap counts per cake (total and last 30 days), visible to admins only.
- Category display names with `/` and `|`; rename and merge with automatic file moves; old category links redirect forever.
- Super admins: Branding editor with live preview and contrast check; Users screen to add, disable, enable and delete admins.

### Verification
- 69 unit tests (`npm test`).
- Live end-to-end checks of every milestone on the Raasa Bake stack (`tests/e2e/`), and `scripts/check-stack.ps1` passing.

[1.0.0]: https://github.com/Evalentics/Glazed/releases/tag/v1.0.0
