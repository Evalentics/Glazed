# Admin API

Base URL: the `ApiUrl` stack output, for example `https://majgfbwe4l.execute-api.us-east-1.amazonaws.com`.

Every route needs a Cognito **ID token** from the admin console sign-in:

```
Authorization: Bearer <id token>
```

Browsers may call the API only from the site's own addresses (the CloudFront domain, and the custom domain with and without `www`).

## Errors

Errors are JSON: `{ "error": "<message>" }`. Messages are safe to show to the user.

| Status | Meaning |
|---|---|
| 400 | Bad input. The message says what is wrong |
| 401 | Missing, expired or invalid token (returned by API Gateway, body `{"message":"Unauthorized"}`) |
| 403 | Signed in, but not in the `admins` or `superadmins` group |
| 404 | The photo does not exist |
| 500 | Unexpected failure. Details are in the Lambda's CloudWatch log |

## Who can call what

| Route | `admins` | `superadmins` | anyone else signed in |
|---|---|---|---|
| `POST /upload-url` | yes | yes | 403 |
| `GET /photos` | yes | yes | 403 |
| `DELETE /photos` | yes | yes | 403 |

Branding and user routes (super admin only) arrive in M5b.

## POST /upload-url

Gets a presigned POST for one photo. The browser then sends the file straight to S3.

Request:

```json
{ "category": "wedding", "contentType": "image/jpeg", "fileSize": 2483112 }
```

| Field | Rule |
|---|---|
| `category` | 2 to 30 lowercase letters, digits or hyphens. A new name creates a new category |
| `contentType` | `image/jpeg`, `image/png` or `image/webp` |
| `fileSize` | Whole number of bytes, 1 to 10485760 (10 MB) |

Response `200`:

```json
{
  "url": "https://glazed-raasa-bake-897768184156.s3.us-east-1.amazonaws.com/",
  "fields": {
    "Content-Type": "image/jpeg",
    "key": "originals/wedding/70f311e1b91f60a2.jpg",
    "bucket": "...", "X-Amz-Algorithm": "...", "X-Amz-Credential": "...",
    "X-Amz-Date": "...", "Policy": "...", "X-Amz-Signature": "..."
  },
  "key": "originals/wedding/70f311e1b91f60a2.jpg"
}
```

The file name is replaced by a random 16-character id. The extension follows the content type.

Uploading: send a `multipart/form-data` POST to `url` with every entry of `fields` first and the file last, in a field named `file`:

```js
const form = new FormData();
for (const [name, value] of Object.entries(fields)) form.append(name, value);
form.append('file', file);
await fetch(url, { method: 'POST', body: form }); // 204 on success
```

The link works for 5 minutes. S3 itself enforces the limits:

- a file over 10 MB is refused with `400 EntityTooLarge`
- a `Content-Type` other than the one requested is refused with `403`

Errors from this route: `400` for a bad category, type or size, for example

```json
{ "error": "Only JPEG, PNG and WebP images are allowed" }
{ "error": "File is larger than 10 MB" }
{ "error": "Category must be 2 to 30 lowercase letters, digits or hyphens" }
```

After the upload, the photo appears in `catalogue.json` within about a minute (see `ARCHITECTURE.md`).

## GET /photos

Lists original photos, newest first. Reads the bucket directly, so a photo shows here as soon as the upload finishes, before its thumbnail exists.

Query: `category` (optional). Without it, photos of all categories are returned.

```
GET /photos?category=wedding
```

Response `200`:

```json
{
  "photos": [
    {
      "id": "70f311e1b91f60a2",
      "category": "wedding",
      "thumbUrl": "/thumbs/wedding/70f311e1b91f60a2.webp",
      "uploadedAt": "2026-12-20T16:25:14.000Z"
    }
  ]
}
```

`thumbUrl` is relative to the site. It returns 403 until the catalogue builder has made the thumbnail.

Errors: `400` when `category` breaks the naming rule.

## DELETE /photos

Deletes one photo: the original, its thumbnail and its display image (FR-17). The catalogue updates within about a minute. When the last photo of a category is deleted, the category disappears (FR-18).

Request:

```json
{ "category": "wedding", "id": "70f311e1b91f60a2" }
```

Response: `204` with no body.

Errors: `400` for a bad category or id, `404` when the photo does not exist.

The bucket is versioned, so a deleted photo can be restored from the S3 console for 30 days.
