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
| `PUT /photos/meta`, `PATCH /photos/meta` | yes | yes | 403 |
| `GET /order-stats` | yes | yes | 403 |
| `POST /order-tap` | public, no sign-in | | |
| `GET /categories`, `GET /categories/suggest`, `PUT /categories`, `POST /categories/nest`, `PUT /categories/priority` | yes | yes | 403 |
| `POST /parents`, `PUT /parents`, `DELETE /parents` | yes | yes | 403 |
| `GET /branding`, `PUT /branding`, `POST /branding/asset-url` | 403 | yes | 403 |
| `GET /users`, `POST /users`, `PATCH /users`, `DELETE /users` | 403 | yes | 403 |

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

Query: `category` (optional). Without it, photos of all categories are returned. `names=1` (only with `category`) adds `originalName` to each photo: the name of the file it was uploaded from, or `null` (FR-51). The zip import uses it to spot duplicates; it reads one small file per photo.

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

Cake codes (FR-37) are not returned here. They are given by the catalogue builder and published in `catalogue.json` as `code`, for example `"code": "RB-0012"`. The admin console reads them from there. Each cake's page is `/cake/<code>/` (FR-38). There is no API for codes; they cannot be set or changed by hand.

Errors: `400` when `category` breaks the naming rule, or `names=1` is sent without a category.

## DELETE /photos

Deletes one photo: the original, its thumbnail and its display image (FR-17). The catalogue updates within about a minute. When the last photo of a category is deleted, the category disappears (FR-18).

Request:

```json
{ "category": "wedding", "id": "70f311e1b91f60a2" }
```

Response: `204` with no body.

Errors: `400` for a bad category or id, `404` when the photo does not exist.

The photo's name, description and price (`meta/<category>/<id>.json`) are deleted with it.

The bucket is versioned, so a deleted photo can be restored from the S3 console for 30 days.

## PUT /photos/meta

Sets the cake name, description and price of one photo (FR-34). Every field except `category` and `id` is optional. Sending them all empty removes the details.

Request:

```json
{
  "category": "wedding",
  "id": "70f311e1b91f60a2",
  "name": "Chocolate truffle cake",
  "description": "Dark chocolate ganache.\nServes 8 to 10.",
  "price": 1250,
  "priceNote": "per kg"
}
```

| Field | Rule |
|---|---|
| `name` | Up to 60 characters |
| `description` | Up to 1000 characters. Line breaks are kept. Link previews show the first 200 |
| `price` | Whole rupees, 1 to 1000000. A number, or a string such as `"1,250"`. Empty for no price |
| `priceNote` | Up to 20 characters, for example `per kg` or `onwards`. Only allowed with a price |

Response `200` with the saved, cleaned values. Empty fields are left out:

```json
{ "details": { "name": "Chocolate truffle cake", "description": "Dark chocolate ganache.\nServes 8 to 10.", "price": 1250, "priceNote": "per kg" } }
```

The details reach `catalogue.json`, and so the public site, through the same rebuild as an upload, in about 25 seconds. `GET /photos` does not return details; the admin console reads them from `catalogue.json`.

Errors: `400` with every problem in one message, for example `{ "error": "Price must be a whole number of rupees from 1 to 10,00,000" }`, and `404` when the photo does not exist.


`originalName` (optional, up to 200 characters) is the name of the uploaded file. Any folder part is removed. It is stored in the details file but never copied to `catalogue.json` or cake pages (FR-51). When a request has no `originalName`, the stored one is kept, so editing details does not lose it.
## GET /branding (super admin)

Returns the saved settings, the product defaults (for "Reset to defaults") and the font choices.

Response `200`:

```json
{
  "branding": {
    "businessName": "Raasa Bake",
    "tagline": "Cakes • Pastries • Desserts",
    "logo": "branding/logo.webp",
    "favicon": "branding/favicon-192.png",
    "colors": { "primary": "#462718", "secondary": "#c49a52", "background": "#faf4ec", "text": "#341e13" },
    "fonts": { "heading": "Georgia", "body": "System" },
    "hero": { "title": "", "image": "" },
    "contact": { "phone": "", "email": "", "whatsapp": "", "address": "" },
    "footer": "",
    "seo": { "title": "", "description": "", "area": "", "googleProfile": "" }
  },
  "defaults": { "businessName": "Cake Shop", "...": "same shape" },
  "fonts": ["Georgia", "Palatino", "Garamond", "Didot", "System", "Helvetica", "Trebuchet", "Verdana"]
}
```

When nothing has been saved yet, `branding` is the defaults. The public site does not use this route; it reads `/branding.json` through CloudFront.

`seo` holds the Search engines settings (FR-55): `title` up to 70 characters, `description` up to 160, `area` up to 60, and `googleProfile`, an `https://` link up to 300 characters. Files saved before 1.4.0 have no `seo`; it reads as empty.

## PUT /branding (super admin)

Saves the full branding object (same shape as above) to `site/branding.json` and clears its CloudFront cache. Visitors see the change within about a minute; measured on the live stack it took 3 seconds.

Response: `204` with no body.

Every value is checked (FR-27). Unknown fields are dropped. Errors return `400` with all problems in one message, for example:

```json
{ "error": "Text colour must be a colour like #1a2b3c. Logo must be an uploaded image under branding/" }
```

| Field | Rule |
|---|---|
| `businessName` | Required, up to 60 characters |
| `tagline` | Up to 100 characters |
| `logo`, `favicon`, `hero.image` | Empty, or a key returned by `POST /branding/asset-url` (`branding/<name>.<png|jpg|jpeg|webp|svg>`) |
| `colors.*` | `#rrggbb` |
| `fonts.heading`, `fonts.body` | One of the `fonts` list |
| `hero.title` | Up to 120 characters |
| `contact.phone` | Up to 30 characters: digits, spaces, `+ ( ) - .` |
| `contact.whatsapp` | 6 to 15 digits, optional leading `+`, with the country code |
| `contact.email` | A valid email address |
| `contact.address`, `footer` | Up to 200 and 300 characters. Line breaks are kept |

Low colour contrast is not an error. The editor warns below 4.5:1 and asks before saving (FR-30).

## POST /branding/asset-url (super admin)

Gets a presigned POST for a logo, favicon or hero image. Upload it the same way as a photo (see `POST /upload-url`), then put the returned `key` in the branding and save.

Request:

```json
{ "kind": "logo", "contentType": "image/svg+xml", "fileSize": 18233 }
```

| Field | Rule |
|---|---|
| `kind` | `logo`, `favicon` or `hero` |
| `contentType` | `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml` |
| `fileSize` | 1 to 1048576 bytes (1 MB) |

Response `200`: `{ "url", "fields", "key": "branding/logo-3f2a9c0d1b7e4a55.svg" }`. Each upload gets a new name, so a browser never shows an old cached logo. Old images stay in the bucket.

## GET /users (super admin)

Lists every account in the user pool, super admins first.

```json
{
  "users": [
    { "email": "admin@evalentics.com", "group": "superadmins", "enabled": true, "status": "invited" },
    { "email": "sales@evalentics.com", "group": "admins", "enabled": true, "status": "active" }
  ]
}
```

`status` is `invited` until the person has chosen their own password, then `active`.

## POST /users (super admin)

Creates an `admins` account. Cognito emails a temporary password, valid for 7 days.

Request: `{ "email": "baker@example.com" }`. Response: `201` with `{ "email": "baker@example.com" }`.

Errors: `400` for an invalid email, `409` when the account exists.

## PATCH /users (super admin)

Enables or disables an admin. Disabling also signs the person out everywhere, so they cannot refresh their session. A token already issued keeps working until it expires, at most 60 minutes.

Request: `{ "email": "baker@example.com", "enabled": false }`. Response: `204`.

## DELETE /users (super admin)

Deletes an admin account. Their photos stay on the site.

Request: `{ "email": "baker@example.com" }`. Response: `204`.

Errors for `PATCH` and `DELETE`: `404` when there is no such account, `403` when the account is a super admin. Super admins can only be changed in the Cognito console or created with `scripts/create-admin.ps1 -SuperAdmin` (FR-31). This also means nobody can lock themselves out from the console.

## PATCH /photos/meta

Marks one cake sold out or available again (FR-41), keeping its name, description and price. Use this instead of `PUT` for the toggle, because a full `PUT` built from `catalogue.json` could undo an edit made in the last 30 seconds.

Request: `{ "category": "wedding", "id": "70f311e1b91f60a2", "soldOut": true }`. Response `200` with the saved details, for example `{ "details": { "name": "Chocolate truffle cake", "price": 1250, "soldOut": true } }`.

`soldOut` is also accepted by `PUT /photos/meta`. It is stored only when `true`, and appears in `catalogue.json` as `"soldOut": true`. A sold-out cake shows "Sold out" and has no Order button.

Errors: `400` when `soldOut` is not `true` or `false`, `404` when the photo does not exist.

## POST /order-tap (public)

Counts one press of "Order on WhatsApp" (FR-42). No sign-in. The site sends it with `navigator.sendBeacon` as `text/plain`, so there is no CORS preflight, and at most once per cake per browser tab session.

Request body: `{"code":"RB-0012"}`. Response: always `204`, also for unknown or malformed codes, so the endpoint reveals nothing. Only codes in `data/codes.json` are stored. The route is limited to 5 requests a second (burst 10); more get `429`.

Each tap is an empty object `orders/<code>/<yyyy-mm-dd>/<time>-<random>`. No IP address or other personal data is stored. A lifecycle rule deletes taps after 400 days.

## GET /order-stats

Order tap counts for the admin console. Admins and super admins only.

```json
{ "counts": { "RB-0012": { "total": 14, "recent": 3 } }, "recentDays": 30 }
```

`recent` covers the last 30 days. Cakes without taps are left out. The counts are read by listing `orders/`, which is fine for tens of thousands of taps; beyond that, monthly summary files would be needed.

All category routes are served by the `categories` Lambda (FR-43 to FR-48).

## GET /categories

Everything the console needs to show and change categories. Admins and super admins.

```json
{
  "categories": [{ "folder": "birthday-cakes-kids", "name": "Kids", "parent": "birthday-cakes", "photos": 4 }],
  "parents": [{ "link": "birthday-cakes", "name": "Birthday Cakes", "children": ["birthday-cakes-kids"] }],
  "renaming": null
}
```

Only folders that hold photos are listed under `categories`. `renaming` is the list of folder moves still running (`[{ from, to, photos }]`), or `null`.

## GET /categories/suggest

Shows which folder and link a display name gives, before anything is saved (FR-43, FR-46). Admins and super admins.

```
GET /categories/suggest?name=Eggless%20%2F%20Jain%20%7C%20Kids&current=eggless-cakes
```

`current` is the folder being renamed, if any, so a category with a numbered folder (`category-3`) keeps it when renamed to another non-Latin name. `parent` is a parent's link, or `parentName` the name of a parent that does not exist yet (used by the zip import's review): the folder is then made from both names, for example `parent=birthday-cakes&name=Kids` gives `birthday-cakes-kids`. With `kind=parent` the name is checked as a new or renamed parent (`current` is then the parent's link).

Response `200`:

```json
{ "name": "Eggless / Jain | Kids", "folder": "eggless-jain-kids", "exists": false, "photos": 0, "title": "Eggless / Jain | Kids" }
```

When `exists` is true, the folder already holds `photos` photos under the display name `title`, so saving would merge. `usedBy` is `"category"`, `"parent"` (the name belongs to a parent and cannot be used for a category) or `null`. `400` with the reason when the name is not allowed, for example `{ "error": "Category names may use letters, digits, spaces and / | & - ' ( ) , . only" }`.

## PUT /categories

Names, renames, merges or moves a category (FR-43 to FR-46). Admins and super admins.

Request: `{ "folder": "wedding-cake", "name": "Wedding & Anniversary", "parent": null, "merge": false }`

`parent`: leave it out to keep the current parent, `null` for the top level, or a parent's link to move the category under it. Moving to another parent changes the folder, so the photos move.

| Response | Meaning |
|---|---|
| `200 { status: "saved", folder, name }` | Only the wording changed; the folder is the same. Visible in about 30 seconds |
| `202 { status: "renaming", from, folder, name, photos }` | The folder changes. The move is queued for the catalogue builder and usually finishes within seconds to a minute |
| `409 { error, merge: { into, intoName, photos, existing } }` | The new folder already holds photos. Send again with `"merge": true` to merge |
| `409 { error }` | Another change is running, the name belongs to a parent, or photos with the same id exist in both categories |
| `400`, `404` | Bad name or parent, or no such category |

During a move, `POST /upload-url`, `PUT` and `PATCH /photos/meta` and `DELETE /photos` for the two categories return `409` with "This category is being renamed. Please try again in a minute."

After a rename, `catalogue.json` has the category under its new `name` with a `title`, and `redirects` maps old folders to new ones, for example `{ "wedding-cake": "wedding-and-anniversary" }`. Cake codes and `/cake/<code>/` pages do not change.

## PUT /categories/priority

Sets the priority of a category or parent on the home page, or of a subcategory on its parent's page (FR-53, FR-54). Admins and super admins.

Request examples:

```json
{ "target": "new-year-cakes", "level": 1, "from": "12-15", "until": "01-05", "yearly": true }
{ "target": "christmas-cakes", "level": 2, "from": "2026-12-01", "until": "2026-12-26" }
{ "target": "birthday-cakes", "level": 3 }
{ "target": "birthday-cakes", "level": 5 }
```

| Field | Rule |
|---|---|
| `target` | a category's folder (with photos) or a parent's link |
| `level` | 1 to 5; 1 is shown first; 5 is normal and removes the priority |
| `from`, `until` | optional; both days are included. Fixed: `YYYY-MM-DD`, either one alone is allowed. Yearly: `MM-DD`, both needed; `from` later than `until` crosses New Year |
| `yearly` | `true` for a period that repeats every year |

Response `200 { status: "saved", target, priority }` (`priority` is `null` for normal). `400` for a bad level or date, or an end before the start; `404` when the target has no photos and is not a parent; `409` while photos are moving.

`GET /categories` returns `priority` (or `null`) for every category and parent, and `catalogue.json` has `priority` on each category and parent that has one. The public site decides whether a period applies from today's date in the shop's time zone (`timeZone` in `config.js`).

## POST /categories/nest

Turns a top-level category that holds photos into a parent with the same name and link, and moves its photos into a new subcategory (FR-48).

Request: `{ "folder": "birthday-cakes", "child": "Classic" }`. Response `202 { status: "renaming", from, folder, parent, name, photos }`, for example `folder` `birthday-cakes-classic`. `409` when the category is already a subcategory (only 2 levels), the child name is in use, or another change is running.

## POST /parents

Creates an empty parent (FR-46). It shows on the site once one of its subcategories holds photos.

Request: `{ "name": "Birthday Cakes" }`. Response `200 { status: "saved", link, name }`. `409` when a category or parent already uses the link.

## PUT /parents

Renames a parent (FR-47). Its link and every subcategory's folder are made from the new name, so the subcategories move with it; cake codes stay the same and old links redirect.

Request: `{ "link": "birthday-cakes", "name": "Celebration Cakes" }`. Response `200` when nothing moves, or `202 { status: "renaming", from, link, name, photos }`. `404` for an unknown parent, `409` for a clash or another change running.

## DELETE /parents

Removes a parent without deleting photos (FR-47). Each subcategory becomes a top-level category named "Parent / Child", for example "Birthday Cakes / Kids". Its folder usually stays the same, so nothing moves.

Request: `{ "link": "birthday-cakes" }`. Response `200`, or `202` when a folder changes. `404` for an unknown parent.

In `catalogue.json`, each category in a parent has `parent` set to the parent's link, and `parents` lists the parents that hold photos: `[{ name, title, count, cover, children }]`, sorted by title, with `children` sorted by title too.
