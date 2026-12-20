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
- [~] Custom domain 
aasabake.com: ACM certificate requested, waiting for DNS validation records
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

- [ ] Default `branding.json`. Move the Raasa Bake look into it: colours from `site/styles.css` (brown `#462718`, gold `#c49a52`, cream `#faf4ec`, text `#341e13`), tagline "Cakes Ã¢â‚¬Â¢ Pastries Ã¢â‚¬Â¢ Desserts", and the logo and favicon already in the bucket under `branding/`. Then put neutral product defaults back in `styles.css`
- [ ] Default `branding.json`
- [ ] `branding` Lambda (get, save, asset upload URL)
- [ ] Branding editor with live preview and contrast check
- [ ] Public site and admin header apply branding
- [ ] `users` Lambda and user management screen
- [ ] `docs/EXTENDING.md`

## M6 Hardening and docs
- [x] Content-Security-Policy and security header check (`scripts/check-stack.ps1`)
- [x] `scripts/deploy.ps1` and `scripts/create-admin.ps1`
- [x] `docs/ADD-A-CUSTOMER.md`, final README
- [~] Full end-to-end check against all acceptance criteria. M1 to M5 and M6 pass on the live stack (browser test 21/21, API test 20/20, stack check 24/24). M5b criteria wait for M5b
