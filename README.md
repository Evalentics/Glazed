# Glazed

Glazed is a white-label cake catalogue portal. Visitors browse cake photos by category. Admins sign in to upload and delete photos. Each customer gets its own AWS stack (bucket, user pool, URL).

Requirements are in `REQUIREMENTS.md`. Task status is in `TASKS.md`. Design notes are in `docs/ARCHITECTURE.md`.

> Status: M1 (infrastructure) is deployed. The catalogue builder, public site and admin console are still to come. See `TASKS.md`.

## Prerequisites

- AWS account access through an SSO CLI profile. This project uses `AdministratorAccess-897768184156` in `us-east-1`.
- AWS CLI v2, AWS SAM CLI and Node.js 22.
- For a custom domain: an ACM certificate in `us-east-1`, and access to the domain's DNS records.

Sign in before running AWS commands:

```
aws sso login --profile AdministratorAccess-897768184156
```

## Quick start

```
npm install
npm run lint
sam validate --lint --region us-east-1 --profile AdministratorAccess-897768184156
sam build
```

## Deploy a customer stack

Replace the values for your customer. `CustomerName` is lowercase letters, digits and hyphens.

```
sam deploy --stack-name glazed-<customer> --region us-east-1 --profile AdministratorAccess-897768184156 \
  --capabilities CAPABILITY_IAM --resolve-s3 \
  --parameter-overrides CustomerName=<customer> CustomerAdminEmail=<owner email>
```

| Parameter | Required | Meaning |
|---|---|---|
| `CustomerName` | yes | Used in resource names, for example `raasa-bake` |
| `CustomerAdminEmail` | yes | Shop owner, added to the `admins` group |
| `SuperAdminEmail` | no | Product owner, added to `superadmins`. Default `admin@evalentics.com` |
| `DomainName` | no | Custom domain such as `raasabake.com` |
| `CertificateArn` | no | ACM certificate in `us-east-1` that covers the domain and `www` |

Both users get an email with a temporary password and must change it at first sign-in.

Upload the site files after a deploy, then clear them from the CloudFront cache:

```
aws s3 sync site/ s3://glazed-<customer>-<account id>/site/ --cache-control "public, max-age=300" --profile AdministratorAccess-897768184156
aws cloudfront create-invalidation --distribution-id <DistributionId> --paths / /index.html /app.js /styles.css --profile AdministratorAccess-897768184156
```

Do not add `--delete` to the sync. It would remove `catalogue.json`, which the Lambda writes and is not in the repo.

## Add photos before the admin console exists

Upload in the S3 console to `originals/<category>/<id>.<ext>`:

- category: 2 to 30 lowercase letters, digits or hyphens, for example `wedding`
- id: 6 to 40 lowercase letters or digits, for example `cake0001`
- type: `jpg`, `png` or `webp`, up to 10 MB

The site updates within a minute or two. Files that break these rules are skipped.

## Custom domain

DNS is managed outside AWS, so the steps are manual:

1. Request a certificate in `us-east-1` for the domain and `www.<domain>` with DNS validation.
2. Add the two validation CNAME records at the DNS provider and wait until the status is `ISSUED`.
3. Deploy with `DomainName` and `CertificateArn`.
4. Point `www` (CNAME) and the bare domain (ALIAS or ANAME) at the `CloudFrontDomain` stack output.

## Create an admin

Add a user to the `admins` group:

```
aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username <email> \
  --user-attributes Name=email,Value=<email> Name=email_verified,Value=true \
  --profile AdministratorAccess-897768184156 --region us-east-1
aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> --username <email> \
  --group-name admins --profile AdministratorAccess-897768184156 --region us-east-1
```

`scripts/create-admin.ps1` will wrap this in M6.

## Remove a stack

The bucket is kept when the stack is deleted, so photos are not lost by accident.

```
aws cloudformation delete-stack --stack-name glazed-<customer> --region us-east-1 --profile AdministratorAccess-897768184156
```

Then empty and delete the bucket by hand if the customer is leaving for good. Remember that versioning is on, so old versions must be removed too.

## Project layout

```
template.yaml        SAM template (bucket, CloudFront, Cognito, API, Lambdas)
src/functions/       one folder per Lambda
src/shared/config.js limits and settings shared by all Lambdas
site/                static public site and admin console
docs/                architecture and other guides
tests/               unit tests
```
