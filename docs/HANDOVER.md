# Handover: state at 1.0.0 and how to continue

Everything needed to pick the work up again. Updated for release 1.0.0 (2026-12-21).

## Where things are

| Item | Value |
|---|---|
| Code | https://github.com/Evalentics/Glazed, branch `main`, tag `v1.0.0` |
| Stack | `glazed-raasa-bake`, AWS account `897768184156`, `us-east-1`, profile `AdministratorAccess-897768184156` |
| Site | https://raasabake.com and https://www.raasabake.com (CloudFront `EK3QNWZ2CEYQA`) |
| Admin API | https://majgfbwe4l.execute-api.us-east-1.amazonaws.com |
| Bucket | `glazed-raasa-bake-897768184156` |
| User pool | `us-east-1_IyN4o5JaC`, client `4o5a8mlg7t7uonf6rpc7ujjhnp` |
| Accounts | `admin@evalentics.com` (super admin), `sales@evalentics.com` (admin) |
| Customer settings | `customers/raasa-bake.json` (code prefix `RB`) |
| Certificate | ACM `ad43f1e8-fa85-43ad-a451-287e024e4fc4`, `raasabake.com` and `www`, DNS validated at the domain's provider |

The Raasa Bake stack is also the development and test stack (decided before M10). There is no separate test stack.

## Status

All milestones M0 to M10 are done; see `TASKS.md`. Requirements FR-1 to FR-45 and NFR-1 to NFR-15 are in `REQUIREMENTS.md`, with decisions under "Resolved".

Live data at release: 3 categories and 7 cakes (`RB-0009` to `RB-0015`). Codes `RB-0001` to `RB-0008` and `RB-0016` to `RB-0018` were used by deleted or test photos; the next new cake gets `RB-0019`.

## How to continue

1. `aws sso login --profile AdministratorAccess-897768184156` (sessions expire; `sam deploy` fails with "Token has expired" when they do).
2. Read `REQUIREMENTS.md`, `TASKS.md`, `docs/ARCHITECTURE.md` and this file. `.kiro/steering/project.md` tells the assistant the same.
3. For a change: unit tests in `tests/`, `npm run lint`, `npm test`, `sam validate --lint`, then `./scripts/deploy.ps1 -Customer raasa-bake` (or `-SiteOnly` for site files only), then a live check with `tests/e2e/` and `./scripts/check-stack.ps1 -Customer raasa-bake`.
4. Update `TASKS.md` and the matching docs in the same commit, and add an entry to `CHANGELOG.md`.

## Private data files (do not edit casually)

| File | Written by | Notes |
|---|---|---|
| `data/codes.json` | catalogue builder only | Code of every photo, the next number, first upload times, page hashes. If damaged the builder stops; restore a previous S3 version. Never lower `next` |
| `data/categories.json` | `photos` Lambda and builder | Display names, redirects, waiting rename. To remove test entries, delete the `qa-` keys from `names` and `redirects` while `pending` is `null`, then run the builder |
| `site/branding.json` | `branding` Lambda | Written once by `deploy.ps1` for a new stack, then only by the editor |
| `site/catalogue.json` | catalogue builder | Rebuilt from the bucket; never upload it |

Run the builder by hand: `aws lambda invoke --function-name glazed-raasa-bake-build-catalogue --payload '{}' --cli-binary-format raw-in-base64-out out.json --profile AdministratorAccess-897768184156 --region us-east-1`.

## Open items for the shop

- Send yourself a cake link on WhatsApp and confirm the preview shows the photo and name (not yet confirmed).
- `RB-0012` and `RB-0013` descriptions are exactly 300 characters, so they were probably cut by the old limit; paste the full text again. Black Forest's description starts with a stray `"`.
- The folder `preminum-half-kg-cakes` is misspelled; rename the category to "Premium Half Kg Cakes".
- Chocolate Truffle's price note said "onwords"; check it says "onwards".

## Ideas not built yet

- Google Drive photo picker in the admin console (discussed: option B, about 1 day plus a Google Cloud project).
- "Forgot password" link, or a "send new invitation" button for super admins.
- QR code per cake for printing (postponed by the customer).
- Showing new photos in the console straight after upload, before the catalogue catches up (option C for FR-24).
- HEIC photos from iPhones.
- A separate test stack, so tests no longer use up real cake codes.
- Photo reordering and choosing a category's cover photo.

## Things that caught us out

- PowerShell 5.1: a backtick inside double quotes is an escape character (Markdown code marks disappear), `$f?v` is read as one variable name, and piping Node output re-encodes non-ASCII text. Write files with the editor or from Node, not from PowerShell strings.
- Headless Chrome pauses background tabs; call `bringToFront()` before clicking in a second tab.
- Lambda refuses an SQS `MaximumConcurrency` above the function's reserved concurrency (1).
- SAM drops the whole HTTP API CORS block when one `!If` wraps the origin list; apply the condition per item.
- A full `PUT` of details built from `catalogue.json` can undo a change made in the last 30 seconds; use `PATCH` for single fields.
