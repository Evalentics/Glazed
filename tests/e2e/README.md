# Live end-to-end checks

These scripts test a **deployed** stack through its real website and API, with headless Chrome. They were used to verify every milestone on the Raasa Bake stack, which also serves as the development and test stack. They are not run by `npm test` (that runs the unit tests in `tests/*.test.js`).

## Before you run them

- They use the Raasa Bake addresses and IDs written at the top of each script (`https://raasabake.com`, the API URL, user pool `us-east-1_IyN4o5JaC`). For another stack, change those first.
- They need Google Chrome installed at the default path, and Node.js 22.
- Install their two dependencies once: `cd tests/e2e` then `npm install`.
- Sign in to AWS (`aws sso login --profile AdministratorAccess-897768184156`). Some scripts read or clean up S3 objects with the AWS CLI.

## Test accounts

Never use a real person's account. Create a temporary admin with a random password, run the test, then delete the account:

```
$pw = 'Gz' + [guid]::NewGuid().ToString('N').Substring(0,14) + 'Q7k'
aws cognito-idp admin-create-user --user-pool-id us-east-1_IyN4o5JaC --username glazed-e2e-admin@example.com --message-action SUPPRESS --user-attributes Name=email,Value=glazed-e2e-admin@example.com Name=email_verified,Value=true --profile AdministratorAccess-897768184156 --region us-east-1
aws cognito-idp admin-set-user-password --user-pool-id us-east-1_IyN4o5JaC --username glazed-e2e-admin@example.com --password $pw --permanent --profile AdministratorAccess-897768184156 --region us-east-1
aws cognito-idp admin-add-user-to-group --user-pool-id us-east-1_IyN4o5JaC --username glazed-e2e-admin@example.com --group-name admins --profile AdministratorAccess-897768184156 --region us-east-1

node category-rename.js glazed-e2e-admin@example.com $pw

aws cognito-idp admin-delete-user --user-pool-id us-east-1_IyN4o5JaC --username glazed-e2e-admin@example.com --profile AdministratorAccess-897768184156 --region us-east-1
```

`--message-action SUPPRESS` stops Cognito from emailing the made-up address. Run one script at a time and wait for it to finish; two runs at once share test categories and confuse each other.

## The scripts

| Script | Checks | Arguments |
|---|---|---|
| `api.js` | Admin API: 401/403, upload limits, S3 policy limits, list and delete | api url, pool id, client id, no-group email, admin email, password |
| `admin-console.js` | Sign-in, forced password change, upload, delete, public site | admin email (with a temporary password), temporary password, new password, no-group email, its password |
| `branding-users.js` | Branding editor, contrast warning, assets, users screen; restores branding afterwards | super admin email, admin email, password, email for a new admin |
| `cake-details.js` | Name, description and price per photo | admin email, password |
| `upload-with-details.js` | Entering details while uploading | admin email, password |
| `codes-whatsapp.js` | Cake codes, cake pages, Order on WhatsApp, search | admin email, password |
| `share-fallback.js` | Share copies the link when the browser has no share menu | none |
| `sold-out-order-taps.js` | Sold out toggle and order tap counts; removes its taps | admin email, password |
| `description-box.js` | 4-line description box, 1000 limit and counter (saves nothing) | admin email, password |
| `category-rename.js` | Category names, rename, merge, redirects | admin email, password |
| `subcategories.js` | Parents, subcategories, parent pages, nest, parent rename and removal, moving between parents; cleans `data/categories.json` | admin email, password |
| `bulk-import.js` | Photo shrinking, Import zip review, CSV details, results with codes, duplicates, non-UTF-8 CSV, template; cleans `data/categories.json`. Needs `scripts/lib/zipwriter.js`; set `GLAZED_ZIPWRITER` to its full path when the script is copied elsewhere | admin email, password |
| `category-priority.js` | Priority dialog, home page order list, public home and parent page order, fixed and yearly periods, validation, priorities kept through rename and parent removal; cleans `data/categories.json`. Set `GLAZED_REPO` to the repo when the script is copied elsewhere | admin email, password |
| `seo.js` | Home page search title after scripts run, Product data on priced cake pages, WhatsApp message name, no CSP errors (reads only) | none |
| `rename-guard.js` | Changes refused while a category moves; restores `data/categories.json` | admin email, password |
| `timing.js` | Time from upload to the photo in `catalogue.json` | none |

## What they leave behind

Every script deletes its own photos (test categories start with `zz-` or `qa-`). Two things cannot be undone:

- **Cake codes:** each test photo uses a code, and codes are never reused, so real cakes skip those numbers.
- **`category-rename.js`** leaves its test names and redirects in `data/categories.json`. Remove the `qa-` entries afterwards (see `docs/HANDOVER.md`).
