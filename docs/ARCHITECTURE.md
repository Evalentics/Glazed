# Architecture

Glazed has no servers and no database. S3 holds the files, CloudFront serves them, Cognito handles sign-in and Lambda does the work behind an HTTP API. One stack serves one customer.

## Diagram

```
Visitor --> CloudFront --> S3 (private bucket)
                              site/        static HTML, CSS, JS, catalogue.json, branding.json
                              originals/   uploaded photos (not readable from the web)
                              display/     1600 px WebP for the lightbox
                              thumbs/      400 px WebP for the grid
                              branding/    logo, favicon, hero image

Admin --> Cognito (sign in) --> JWT
Admin --> HTTP API (JWT authorizer)
            POST   /upload-url  --> presign
            GET    /photos      --> photos
            DELETE /photos      --> photos
Admin --> S3 (presigned POST) --> event --> SQS --> build-catalogue
                                                      makes thumbs and display images
                                                      writes site/catalogue.json
                                                      invalidates CloudFront
```

Deployed today (M1): bucket, CloudFront, Cognito, HTTP API and placeholder Lambdas. The SQS queue and the real Lambda code arrive in M2 and M4.

## S3 layout and access

| Prefix | Who can read | Who can write |
|---|---|---|
| `site/` | CloudFront | deploy script, `build-catalogue` (catalogue.json), `branding` Lambda (branding.json) |
| `originals/` | nobody on the web | browser through a presigned POST, deleted by `photos` |
| `display/`, `thumbs/` | CloudFront | `build-catalogue` |
| `branding/` | CloudFront | browser through a presigned POST (super admin) |

The bucket blocks all public access. The bucket policy lets only this CloudFront distribution read `site/`, `display/`, `thumbs/` and `branding/`. Versioning is on and old versions expire after 30 days.

CloudFront uses two origins on the same bucket. The `site` origin has the path `/site`, so `/` maps to `site/index.html`. The `media` origin has no path and serves `thumbs/*`, `display/*` and `branding/*`. A CloudFront function adds `index.html` to folder requests such as `/admin/`.

## Sign-in and permissions

- Cognito user pool with sign-in by email. Self-signup is off.
- Groups: `admins` can manage photos. `superadmins` can also manage branding and users.
- The API's JWT authorizer rejects requests without a valid token. Each Lambda then checks the group claim and returns 403 for anyone else.
- Tokens: 60 minutes for access and ID tokens, 30 days for the refresh token.

## Lambdas

| Function | Job | Notes |
|---|---|---|
| `presign` | Create a presigned POST for a photo | Role can only `PutObject` under `originals/` |
| `photos` | List and delete photos | Role can list the bucket and delete under `originals/`, `display/`, `thumbs/` |
| `build-catalogue` | Make thumbnails, rewrite `catalogue.json` | 1024 MB, 120 s, reserved concurrency 1 so rebuilds never overlap |

Every Lambda has its own IAM role and a log group with 14-day retention. All of them run Node.js 22 on arm64 and share code from `src/shared/`.

## Why each service

| Service | Reason |
|---|---|
| S3 | Cheap storage for photos and static files, with versioning for undo |
| CloudFront | HTTPS, caching, custom domain and security headers in front of a private bucket |
| Cognito | Managed sign-in, so the app never handles passwords |
| HTTP API | Cheaper and simpler than REST API, with a built-in JWT authorizer |
| Lambda | Pay per use, no servers |
| SQS (M2) | Batches upload events so a bulk upload causes one rebuild |
| ACM | Free certificate for the custom domain |

## Custom domain

The domain is optional. When `DomainName` and `CertificateArn` are set, CloudFront serves the bare domain and `www` with the ACM certificate (TLS 1.2 or higher), and API CORS allows both names. DNS lives outside AWS, so records are added by hand. See the README.

## Cost

About 25 to 160 rupees a month per customer at the expected volume. The main costs are S3 storage, CloudWatch logs and CloudFront transfer beyond the free tier.
