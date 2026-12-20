# Cake Catalogue: Requirements

Status: Draft v0.1

## 1. Purpose

A lightweight web application that shows cake photos grouped by category. Photos are stored in Amazon S3. Visitors browse a static catalogue. Admin users sign in to upload, organise and delete photos through an admin console.

## 2. Scope

### In scope
- Public catalogue site (static, read-only).
- Admin console (login, upload, list, delete, create category).
- Automatic catalogue and thumbnail regeneration when photos change.
- Infrastructure as code and a one-command deployment.

### Out of scope (v1)
- Online ordering, payments, shopping cart.
- Customer accounts, comments, likes.
- Custom domain and TLS certificate setup (can be added later).
- Photo editing, watermarking, multi-language.
- Prices and descriptions (see 10. Future).

## 3. Users

| Role | Description | Access |
|---|---|---|
| Visitor | Anonymous public user | View catalogue only |
| Admin | Shop owner or staff, created manually | Visitor access plus admin console |

## 4. Assumptions

- One AWS account (`897768184156`) and one region (`us-east-1`). Access is through the SSO CLI profile `AdministratorAccess-897768184156`. All AWS commands and scripts must pass `--profile` explicitly. No static access keys are used.
- Fewer than 5 admins, fewer than 20 categories, fewer than 2,000 photos.
- Traffic is low (under 10,000 page views a month).
- Deployment tooling: AWS CLI configured on the developer machine with permissions to create the stack.
- Runtime: Node.js 20. Infrastructure: AWS SAM (CloudFormation). Front end: plain HTML, CSS and JavaScript, no framework and no build bundler.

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
- FR-9: Only users in the Cognito group `admins` can call admin APIs. All other requests return 403.
- FR-10: First sign-in with a temporary password forces a password change.
- FR-11: Sessions use Cognito tokens. The admin UI signs out when the refresh token expires.

### 5.3 Admin photo management
- FR-12: An admin can select an existing category or create a new one. Category names are lowercase letters, digits and hyphens, 2 to 30 characters.
- FR-13: An admin can upload one or many photos at once (drag and drop or file picker), with per-file progress and error display.
- FR-14: Accepted types: JPEG, PNG, WebP. Maximum 10 MB per file. Other files are rejected in the browser and again on the server.
- FR-15: Uploads go directly from the browser to S3 using presigned URLs. Files do not pass through Lambda.
- FR-16: The admin console lists photos per category with thumbnails.
- FR-17: An admin can delete a photo after a confirmation prompt. Deleting removes the original and its thumbnail.
- FR-18: An admin can delete an empty category (it disappears once it has no photos, so no separate action is required in v1).
- FR-19: Uploaded file names are replaced with a generated unique ID, keeping the extension, to avoid collisions and unsafe names.

### 5.4 Catalogue regeneration
- FR-20: Any object created or deleted under `originals/` triggers a Lambda that regenerates thumbnails for new photos and rewrites `catalogue.json`.
- FR-21: Thumbnails are WebP, 400 px wide, aspect ratio preserved. A larger display version (1600 px wide, WebP) is also generated for the lightbox.
- FR-22: After `catalogue.json` is written, the CloudFront cache entry for it is invalidated.
- FR-23: Regeneration is idempotent. Running it twice gives the same result. Concurrent runs must not corrupt `catalogue.json` (reserved concurrency of 1 on the function).
- FR-24: The admin console shows the new photo within 30 seconds of upload (polling the catalogue until the new photo appears).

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

## 7. Architecture

```
Visitor ──► CloudFront ──► S3 (private bucket)
                              ├─ site/            static HTML, CSS, JS, catalogue.json
                              ├─ originals/<category>/<id>.<ext>
                              ├─ display/<category>/<id>.webp
                              └─ thumbs/<category>/<id>.webp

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
| Auth | Cognito User Pool | Managed, no custom password handling |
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
          "display": "display/wedding/a1b2c3.webp", "uploadedAt": "..." }
      ]
    }
  ]
}
```
S3 is the source of truth. There is no database. `catalogue.json` is rebuilt from the bucket listing.

### API contract
All admin routes need `Authorization: Bearer <id token>`.

| Method and path | Request | Response |
|---|---|---|
| `POST /upload-url` | `{ category, contentType, fileSize }` | `{ url, fields, key }` (presigned POST) |
| `GET /photos?category=x` | none | `{ photos: [{ id, category, thumbUrl, uploadedAt }] }` |
| `DELETE /photos` | `{ category, id }` | `204` |

Errors use `{ "error": "<message>" }` with 400 (validation), 401, 403, 500.

## 8. Repository Layout

```
cake-catalogue/
├─ REQUIREMENTS.md
├─ README.md
├─ template.yaml                  # SAM template
├─ package.json
├─ src/
│  ├─ functions/
│  │  ├─ presign/
│  │  ├─ photos/                  # list and delete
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
| M6 Hardening and docs | Security headers, README, deploy script | NFR-3 checklist passes. A new developer can deploy from the README |

### Definition of done
- All FRs in scope pass manual end-to-end checks on a deployed stack.
- Unit tests pass for validation, key parsing and catalogue building.
- No public S3 access, confirmed by the bucket policy and Block Public Access settings.
- README documents prerequisites, deployment, creating an admin and removing the stack.

## 10. Future (not in v1)
- Cake name, description and price per photo (`metadata.json` or DynamoDB).
- Custom domain with ACM and Route 53.
- Photo reordering and cover selection.
- Bulk category rename.

## 11. Open Questions
1. Should deleting a category with photos be allowed, or only per-photo deletion?
2. Is a visual style or brand colour needed for the site?
3. Who are the first admin users (emails)?

Resolved: AWS account `897768184156`, region `us-east-1`, SSO profile `AdministratorAccess-897768184156`.
