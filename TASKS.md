# Glazed: Task Tracker

Status: `[ ]` to do, `[~]` in progress, `[x]` done. Update this file in the same commit as the work.

## M0 Planning
- [x] Write requirements (`REQUIREMENTS.md`)
- [x] Create Git repo and connect GitHub remote
- [x] Set AWS SSO profile, install SAM CLI
- [x] Push to GitHub
- [x] Rename local folder `cake-catalogue` to `glazed`

## M1 Infrastructure
- [x] `package.json`, `.eslintrc`, `src/shared/config.js`
- [x] `template.yaml`: S3 bucket (private, versioned), CloudFront with OAC and security headers
- [x] `template.yaml`: Cognito pool, groups `admins` and `superadmins`, two users
- [x] `template.yaml`: HTTP API with JWT authorizer, placeholder Lambdas
- [x] `sam validate` and `sam build` pass
- [x] Custom domain `raasabake.com`: ACM certificate issued, attached to CloudFront, DNS records live
- [x] Deploy stack `glazed-raasa-bake` and check the site loads over HTTPS
- [x] `README.md` first version, `docs/ARCHITECTURE.md`

## M2 Catalogue builder
- [x] Shared helpers: S3 key parsing, validation
- [x] `build-catalogue` Lambda: thumbnails, display images, `catalogue.json`
- [x] SQS queue with batching window, CloudFront invalidation
- [x] Unit tests for key parsing and catalogue building

## M3 Public site
- [x] Home page with category cards
- [x] Category grid with lazy loading
- [x] Lightbox with keyboard support
- [x] Deep links with URL hash

## M4 Admin APIs
- [x] Group check helper (`admins`, `superadmins`)
- [x] `POST /upload-url` (presigned POST with size and type limits)
- [x] `GET /photos` and `DELETE /photos`
- [x] `docs/API.md`

## M5 Admin UI
- [x] Login with Cognito, forced password change
- [x] Upload with progress and errors
- [x] Photo list and delete with confirmation

## M5b Branding and users
- [x] Default `branding.json`: product defaults in `src/shared/branding.js`; Raasa Bake's look moved into its own `branding.json`, seeded from `customers/raasa-bake.json`; neutral defaults back in `styles.css`
- [x] `branding` Lambda (get, save, asset upload URL)
- [x] Branding editor with live preview and contrast check
- [x] Public site and admin header apply branding
- [x] `users` Lambda and user management screen
- [x] `docs/EXTENDING.md`

## M6 Hardening and docs
- [x] Content-Security-Policy and security header check (`scripts/check-stack.ps1`)
- [x] `scripts/deploy.ps1` and `scripts/create-admin.ps1`
- [x] `docs/ADD-A-CUSTOMER.md`, final README
- [x] Full end-to-end check against all acceptance criteria on the live stack: M1 to M5 browser test 21/21, API test 20/20, M5b test 41/41, stack check 24/24

## M7 Cake details (name, description, price)
- [x] Details rules and limits (`src/shared/details.js`, `config.js`), unit tests
- [x] `PUT /photos/meta`; delete also removes the details file
- [x] Catalogue builder reads `meta/` into `catalogue.json`; S3 events for `meta/`
- [x] Admin console: details on each photo card and an edit form
- [x] Public site: name and price in the grid, full details in the lightbox, name as alt text
- [x] Live end-to-end check (25/25) and docs
- [x] Enter details while uploading: review cards with preview, Upload button, details saved after each upload (live check 18/18)

## M8 Cake codes and WhatsApp orders
- [x] Code rules (`src/shared/codes.js`), cake page (`src/shared/cakepage.js`), order message (`site/order.js`), unit tests
- [x] Catalogue builder: codes in `data/codes.json`, share JPEGs, `/cake/<code>/` pages, cache clear
- [x] Stack: `CodePrefix` parameter, IAM, `share/*` on CloudFront and in the bucket policy
- [x] Public site: code in grid and lightbox, Order on WhatsApp, Share, cake page script
- [x] Admin console: code on each photo, search by code or name, code shown after upload
- [x] Shop WhatsApp number in Raasa Bake branding (`+919356226488`)
- [x] Deploy and live end-to-end check (22/22 incl. Share copy fallback)
- [x] Docs

## M9 Sold out and order taps
- [x] Sold-out flag in details, catalogue and cake pages; hidden Order button (FR-41)
- [x] `PATCH /photos/meta` so the toggle keeps other details
- [x] `orders` Lambda: public rate-limited `POST /order-tap`, admin `GET /order-stats`; lifecycle rule (FR-42)
- [x] Admin console: Mark sold out / available, order taps on cards, sort by taps
- [x] Unit tests (59) and live end-to-end check (21/21)
- [x] Docs

## M10 Category names and renames
- [x] Name and folder rules, redirects, move plan (`src/shared/categories.js`), unit tests (69 in total)
- [x] `GET /categories/suggest` and `PUT /categories` in the `photos` Lambda; busy guard on uploads, details, sold out and delete
- [x] Catalogue builder: runs a waiting rename first (copy, then delete), re-maps codes, keeps first upload times, publishes titles and redirects
- [x] Stack: permissions, queue message from the API, builder timeout 300 s, queue visibility 1800 s
- [x] Public site: display names everywhere, old links redirect
- [x] Admin console: display name for new categories with link preview, Rename category dialog with merge warning
- [x] Live end-to-end check (22/24, the 2 misses were test timing; busy guard then checked separately 6/6) and docs

## M11 Parent categories and subcategories
- [x] Parents, subcategory links and the waiting-change format with several moves (`src/shared/categories.js`, `src/shared/categorystore.js`), unit tests (76 in total)
- [x] New `categories` Lambda for all category routes, including `POST /categories/nest` and `/parents`; category routes removed from `photos`
- [x] Catalogue builder: several moves per change, `parent` on each category, `parents` in `catalogue.json`, cake pages with "Parent › Child"
- [x] Public site: parent cards on the home page, parent page with alphabetical subcategory cards, back link to the parent
- [x] Admin console: Categories tab (create, rename, remove parents, move into a subcategory), parent picker in Rename and Upload
- [x] Live end-to-end check `tests/e2e/subcategories.js` (34/34) and docs

## M12 Photo shrinking and zip import
- [x] Settings in `src/shared/config.js` (`shrink`, `bulk`, `originalNameMax`) passed to the browser by `deploy.ps1`
- [x] Original file name kept privately in the details file; `GET /photos?names=1`; never copied to `catalogue.json` or cake pages
- [x] `parentName` option for `GET /categories/suggest`
- [x] Shrinking to 2,500 px in the browser for every upload (`site/admin/admin.js`)
- [x] Zip reading without a library (central directory, zip64, UTF-8 and code page 437 names, CRC check), layout rules, CSV parsing and checks, import plan, duplicate check, CSV template and results (`site/admin/bulk.js`), unit tests (93 in total)
- [x] Import zip tab: review, progress, Stop, Retry failed, results download (`site/admin/admin-import.js`)
- [x] Sample zip `samples/bulk-import-sample.zip` made by `scripts/make-sample-zip.js`
- [x] Live end-to-end check `tests/e2e/bulk-import.js` (29/29) and docs

## M13 Category priority
- [x] `priority` in `data/categories.json`, checks (`cleanPriority`), kept through renames, moves, merges and parent removal
- [x] `PUT /categories/priority` in the `categories` Lambda; `GET /categories` returns priorities
- [x] Catalogue builder publishes `priority` on categories and parents
- [x] `site/priority.js`: periods (fixed and yearly, across New Year, 29 Feb), sorting, shop time zone; public home page and parent page sort by it
- [x] Admin console: Priority dialog, badges, "Home page order today" list; `timeZone` in `config.js`
- [x] Unit tests (104 in total), live end-to-end check `tests/e2e/category-priority.js` (23/23) and docs

## M14 Search engines (step 1)
- [x] Search engines section in branding (title, description, area, Google Business Profile link), checked in `src/shared/branding.js`
- [x] `src/shared/seo.js`: home page tags, Bakery and Product data, robots.txt, sitemap.xml; Product data on cake pages
- [x] Catalogue builder writes the home page tags, robots.txt and sitemap.xml when they change; runs after branding saves (S3 notification) and after each deploy (queue message from `deploy.ps1`)
- [x] Public site keeps the search title on the home view
- [x] Unit tests (112 in total), live check `tests/e2e/seo.js` (6/6), `docs/SEO-SETUP.md` for Search Console and the Business Profile
- [x] Step 3: Search Console verified (HTML file in `customers/raasa-bake/site/`) and sitemap submitted
- [ ] Step 3 by the shop: Business Profile checklist, reviews, Rich Results Test (`docs/SEO-SETUP.md`)
- [ ] Step 2 (category pages), to be decided after 4 to 8 weeks of Search Console data
