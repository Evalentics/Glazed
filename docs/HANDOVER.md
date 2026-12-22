# Handover: state at 1.4.0 and how to continue

Everything needed to pick the work up again. Updated for release 1.4.0 (2026-12-22).

## Where things are

| Item | Value |
|---|---|
| Code | https://github.com/Evalentics/Glazed, branch `main`, tags `v1.0.0` to `v1.4.0` |
| Stack | `glazed-raasa-bake`, AWS account `897768184156`, `us-east-1`, profile `AdministratorAccess-897768184156` |
| Site | https://raasabake.com and https://www.raasabake.com (CloudFront `EK3QNWZ2CEYQA`) |
| Admin API | https://majgfbwe4l.execute-api.us-east-1.amazonaws.com |
| Bucket | `glazed-raasa-bake-897768184156` |
| User pool | `us-east-1_IyN4o5JaC`, client `4o5a8mlg7t7uonf6rpc7ujjhnp` |
| Accounts | `admin@evalentics.com` (super admin), `sales@evalentics.com` (admin) |
| Customer settings | `customers/raasa-bake/settings.json` (code prefix `RB`; `timeZone` not set, so Asia/Kolkata); `customers/raasa-bake/site/` holds the Google verification file |
| Certificate | ACM `ad43f1e8-fa85-43ad-a451-287e024e4fc4`, `raasabake.com` and `www`, DNS validated at the domain's provider |

The Raasa Bake stack is also the development and test stack (decided before M10). There is no separate test stack.

The deployed version is shown at the bottom of every admin page; the "i" next to it shows the commit and deploy time. At handover it is `1.3.0`, commit `8fb3200`.

## Status

All milestones M0 to M14 (step 1) are done; see `TASKS.md`. Requirements FR-1 to FR-57 and NFR-1 to NFR-15 are in `REQUIREMENTS.md`.

| Release | Contents |
|---|---|
| 1.0.0 | M0 to M10: catalogue, admin console, branding, users, cake details, codes and WhatsApp orders, sold out and order taps, category names and renames |
| 1.1.0 | M11 parent categories and subcategories (2 levels); M12 photo shrinking to 2,500 px and the Import zip tab with CSV details |
| 1.2.0 | Version line in the admin console ("Developed by Evalentics Pvt. Ltd", build details on hover) |
| 1.3.0 | M13 category priority 1 to 5 with fixed or yearly periods |
| 1.4.0 | M14 search engines: home page search tags from Branding, Bakery and Product data, robots.txt, sitemap.xml; customer folders |

Checks at 1.4.0: unit tests 112/112; `seo.js` 6/6; earlier: live tests `subcategories.js` 34/34, `bulk-import.js` 29/29, `category-priority.js` 23/23; `check-stack.ps1` all passed.

Live data at handover: parent "Kids Birthday" with "Six Month Birthday" (15 cakes, `RB-0034` to `RB-0048`). The next new cake gets `RB-0059`; the numbers in between were used by deleted or test photos. `data/categories.json` still holds the names of the shop's own deleted "Test …" categories; they show nowhere and are harmless.

## How to continue

1. `aws sso login --profile AdministratorAccess-897768184156` (sessions expire; `sam deploy` fails with "Token has expired" when they do).
2. Read `REQUIREMENTS.md`, `TASKS.md`, `docs/ARCHITECTURE.md` and this file. `.kiro/steering/project.md` tells the assistant the same.
3. Work on a feature branch. For a change: unit tests in `tests/`, `npm run lint`, `npm test`, `sam validate --lint`, then `./scripts/deploy.ps1 -Customer raasa-bake` (or `-SiteOnly`), then a live check with `tests/e2e/` and `./scripts/check-stack.ps1 -Customer raasa-bake`.
4. Update `TASKS.md`, the matching docs and `CHANGELOG.md` in the same commit.
5. To release: raise `version` in `package.json`, give the changelog section its number and date, merge to `main`, tag `vX.Y.Z`, push, deploy from `main` (so the admin footer shows the tagged commit with no "+ local changes"), and create the GitHub release from the changelog section.

## Private data files (do not edit casually)

| File | Written by | Notes |
|---|---|---|
| `data/codes.json` | catalogue builder only | Code of every photo, the next number, first upload times, page hashes. If damaged the builder stops; restore a previous S3 version. Never lower `next` |
| `data/categories.json` | `categories` Lambda and builder | Display names, parents (`parents`, `parentOf`), priorities (`priority`), redirects, and at most one waiting change (`pending`). To remove test entries, delete the `qa-` keys from `names`, `parents`, `parentOf`, `priority` and `redirects` while `pending` is `null`, then run the builder |
| `meta/<category>/<id>.json` | `photos` Lambda | Cake details and the private `originalName` used by the duplicate check; never copied to `catalogue.json` |
| `site/branding.json` | `branding` Lambda | Written once by `deploy.ps1` for a new stack, then only by the editor |
| `site/catalogue.json` | catalogue builder | Rebuilt from the bucket; never upload it |

Run the builder by hand: `aws lambda invoke --function-name glazed-raasa-bake-build-catalogue --payload '{}' --cli-binary-format raw-in-base64-out out.json --profile AdministratorAccess-897768184156 --region us-east-1`.

## Live tests

Scripts in `tests/e2e/` (see its README). Dependencies are installed in `%TEMP%\glazed-m4-test` (puppeteer-core 23, amazon-cognito-identity-js 6). Each run creates the temporary admin `glazed-e2e-admin@example.com` with a random password and deletes it afterwards; run the script from a `.ps1` file, because long multi-line PowerShell commands and `Start-Process -Wait` proved unreliable. `bulk-import.js` needs `GLAZED_ZIPWRITER`, `category-priority.js` needs `GLAZED_REPO` when copied out of the repo. Every run uses cake codes.

## Open items for the shop

- Search engines: Search Console is verified and `sitemap.xml` submitted. Still to do, see `docs/SEO-SETUP.md`: Business Profile checklist (website link, exact name, address and phone as in Branding; tidy "Shop number 2 &3"), reviews, Rich Results Test. In 4 to 8 weeks, look at Search Console Performance and decide on Step 2, static category pages.

- Give the New Year category priority 1, every year 15 Dec to 5 Jan, so it comes first each December.
- Send yourself a cake link on WhatsApp and confirm the preview shows the photo and name (not yet confirmed).

## Ideas not built yet

- Ribbons or labels on prioritised cards ("New Year special"), and hiding categories outside their period.
- Google Drive photo picker in the admin console (discussed: option B, about 1 day plus a Google Cloud project).
- "Forgot password" link, or a "send new invitation" button for super admins.
- QR code per cake for printing (postponed by the customer).
- HEIC photos from iPhones (the import reports them; the browser cannot shrink them).
- A separate test stack, so tests no longer use up real cake codes.
- Photo reordering inside a category and choosing a category's cover photo.

## Things that caught us out

- PowerShell 5.1: a backtick inside double quotes is an escape character (Markdown code marks disappear), `$f?v` is read as one variable name, `\"` does not escape a quote, and piping Node output re-encodes non-ASCII text. Write files with the editor or from a Node script file, not from PowerShell strings.
- Git turns files into CRLF on checkout (`core.autocrlf`), so editing scripts must match `\r\n` too; normalise to `\n`, edit, then write back.
- Headless Chrome pauses background tabs; call `bringToFront()` before clicking in a second tab. Screenshot clips use page coordinates, not on-screen ones.
- Lambda refuses an SQS `MaximumConcurrency` above the function's reserved concurrency (1).
- SAM drops the whole HTTP API CORS block when one `!If` wraps the origin list; apply the condition per item.
- A full `PUT` of details built from `catalogue.json` can undo a change made in the last 30 seconds; use `PATCH` for single fields.
- Category folders come from the display name. Naming folder `qa-prio-alpha` "QA Alpha" queues a file move to `qa-alpha`, and the next category change is refused until it finishes. Pick folders that match their names in tests.
- The Categories tab once showed photo counts from before a delete, so a move failed with "Category not found"; it now reloads on open, after deletes and after refused changes.
