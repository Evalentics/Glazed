# Architecture

Glazed has no servers and no database. S3 holds the files, CloudFront serves them, Cognito handles sign-in and Lambda does the work behind an HTTP API. One stack serves one customer.

## Diagram

```
Visitor --> CloudFront --> S3 (private bucket)
                              site/        static HTML, CSS, JS, catalogue.json, branding.json
                              originals/   uploaded photos (not readable from the web)
                              display/     1600 px WebP for the lightbox
                              thumbs/      400 px WebP for the grid
                              meta/        name, description and price per photo (not readable from the web)
                              share/       600 px JPEG per photo for link previews in WhatsApp
                              site/cake/   one page per cake, /cake/<code>/
                              data/        codes.json: the code of every photo (not readable from the web)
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

Deployed today (M5b): bucket, CloudFront, Cognito, HTTP API, SQS queues, five Lambdas (`presign`, `photos`, `build-catalogue`, `branding`, `users`), the public site and the admin console at `/admin/` with branding and user management for super admins. See `API.md` for the routes.

## S3 layout and access

| Prefix | Who can read | Who can write |
|---|---|---|
| `site/` | CloudFront | deploy script, `build-catalogue` (catalogue.json), `branding` Lambda (branding.json) |
| `originals/` | nobody on the web | browser through a presigned POST, deleted by `photos` |
| `display/`, `thumbs/` | CloudFront | `build-catalogue` |
| `share/`, `site/cake/` | CloudFront | `build-catalogue` |
| `data/` | `build-catalogue` | `build-catalogue` only |
| `meta/` | `build-catalogue` (copies into `catalogue.json`) | `photos` (`PUT /photos/meta`, and delete); `build-catalogue` removes orphans |
| `branding/` | CloudFront | browser through a presigned POST (super admin) |

The bucket blocks all public access. Its CORS rule accepts browser `POST` uploads only from the site's own addresses. The bucket policy lets only this CloudFront distribution read `site/`, `display/`, `thumbs/` and `branding/`. Versioning is on and old versions expire after 30 days.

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
| `photos` | List and delete photos, save their details | Role can list the bucket, delete under `originals/`, `display/`, `thumbs/`, and write or delete under `meta/` |
| `categories` | Category names, renames, merges, parents and subcategories (FR-43 to FR-48) | All admins. Can list `originals/`, read and write `data/categories.json`, and send to the catalogue queue; it never moves files itself |
| `build-catalogue` | Make thumbnails, rewrite `catalogue.json` | 1024 MB, 120 s, reserved concurrency 1 so rebuilds never overlap |
| `branding` | Read and save `branding.json`, presign logo and image uploads | Super admins only. Can only touch `site/branding.json` and `branding/` |
| `users` | List, create, enable, disable and delete admins | Super admins only. Cognito actions on this pool only; super admin accounts are refused |

Every Lambda has its own IAM role and a log group with 14-day retention. All of them run Node.js 22 on arm64 and share code from `src/shared/`.

## Why each service

| Service | Reason |
|---|---|
| S3 | Cheap storage for photos and static files, with versioning for undo |
| CloudFront | HTTPS, caching, custom domain and security headers in front of a private bucket |
| Cognito | Managed sign-in, so the app never handles passwords |
| HTTP API | Cheaper and simpler than REST API, with a built-in JWT authorizer |
| Lambda | Pay per use, no servers |
| SQS | Batches upload events so a bulk upload causes one rebuild |
| ACM | Free certificate for the custom domain |

## Custom domain

The domain is optional. When `DomainName` and `CertificateArn` are set, CloudFront serves the bare domain and `www` with the ACM certificate (TLS 1.2 or higher), and API CORS allows both names. DNS lives outside AWS, so records are added by hand. See the README.

## Cost

About 25 to 160 rupees a month per customer at the expected volume. The main costs are S3 storage, CloudWatch logs and CloudFront transfer beyond the free tier.

## Catalogue rebuild

1. A photo is added to or removed from `originals/<category>/<id>.<ext>`, or its details file `meta/<category>/<id>.json` is saved or removed.
2. S3 sends an event to the `catalogue` SQS queue.
3. Lambda waits up to 5 seconds (or 100 messages), then runs `build-catalogue` once for the whole batch.
4. The function lists `originals/`, `thumbs/`, `display/` and `meta/`, makes missing WebP images (400 px and 1600 px, never enlarged), deletes images and details files whose original is gone, reads each photo's details (name, description, price), checks them again, and writes `site/catalogue.json`. Reading the details files costs about one S3 request per photo with details on each rebuild, which is a fraction of a rupee even at 2,000 photos.
5. If the catalogue changed, it invalidates `/catalogue.json` in CloudFront.

Keys that do not match the layout are logged and skipped. A photo that fails to resize is logged with its key and left out of the catalogue. Messages that fail 10 times go to the `catalogue-dlq` queue.
Measured on the live stack: a photo appears in `catalogue.json` 23 to 25 seconds after it lands in S3. About 21 seconds of that is S3, SQS and Lambda delivering the event; the rebuild itself takes about one second. A 30-second window took about 48 seconds, so the window was lowered to meet FR-24.

## Cake codes, cake pages and WhatsApp orders

- **Codes** (FR-37): on each rebuild, `build-catalogue` reads `data/codes.json`, gives every new photo the next number with the stack's `CodePrefix` (`RB-0013`), and drops entries of deleted photos. The counter only goes up, so a code is never reused. The function never runs twice at once, so codes are unique without a database or locking. A damaged `codes.json` stops the rebuild rather than starting the numbers again; restore it from a previous S3 version.
- **Cake pages** (FR-38): for every ready photo, the builder renders `site/cake/<code>/index.html` (`src/shared/cakepage.js`) with Open Graph tags pointing at `share/<category>/<id>.jpg`. It stores a hash of each page in `codes.json` and only rewrites pages whose content changed, then clears `/cake/*` in CloudFront with one wildcard path. Pages of deleted photos are deleted. The business name in a page's title is read from `branding.json` at build time; colours, logo and the order button are applied in the browser.
- **Ordering** (FR-39, FR-40): `site/order.js` builds the `wa.me` link from the WhatsApp number in `branding.json` and a message with the cake's name, code and page link. Opening WhatsApp is a normal link, so the strict Content-Security-Policy is unchanged. Share uses the phone's share menu, or copies the link.

## Admin console

`/admin/` is plain HTML and JavaScript, like the public site.

- Sign-in uses the Cognito user pool through `amazon-cognito-identity-js` (Apache-2.0), shipped as one file in `site/admin/vendor/`, so no third-party script host is needed. Passwords are checked with SRP and never sent in clear.
- The library keeps the tokens in the browser's local storage and refreshes them. When the refresh token expires (30 days), the console signs out.
- `site/config.js` holds the API URL, Cognito IDs and upload limits. `scripts/deploy.ps1` writes it from the stack outputs and `src/shared/config.js`, so browser and Lambda limits never drift apart. It is not in Git.
- Uploads use `XMLHttpRequest` because `fetch` cannot report upload progress. Three files upload at a time.
- After an upload the console polls `catalogue.json` every 3 seconds until the new photos appear (FR-24).
## Branding

Each customer's look is one file, `site/branding.json`, served by CloudFront at `/branding.json`.

1. On the first deploy, `scripts/deploy.ps1` writes it from the product defaults (`src/shared/branding.js`) plus the optional `branding` section of `customers/<name>/settings.json`. It never overwrites an existing file.
2. The super admin edits it in the admin console. The `branding` Lambda validates every value, writes the file and clears its CloudFront cache (FR-27, FR-28). Logos and images upload straight to `branding/` with a presigned POST, each under a new random name.
3. `site/branding.js` loads the file on every page and applies it: colours and fonts as CSS variables, the logo or name, tagline, hero, contact details and footer (FR-26, FR-32). The admin header and the editor's live preview use the same code. The header and footer stay hidden until the file has loaded, so visitors never see the default look flash first. If the file cannot be loaded, the page shows the defaults from `styles.css`.

Fonts are chosen from a fixed list of web-safe stacks in `config.js`, so no font service is needed and the CSP stays strict. SVG logos are allowed; the CSP stops any script inside an SVG from running.
## Sold out and order taps

- **Sold out** (FR-41) is a field in the photo's details file (`meta/`). The catalogue builder copies it into `catalogue.json` and the cake page. The public site hides the Order button for sold-out cakes. The admin toggle uses `PATCH /photos/meta`, which changes only that field on the server.
- **Order taps** (FR-42) go through the `orders` Lambda. `POST /order-tap` is the only public, unauthenticated API route. It is rate-limited on API Gateway, accepts only codes listed in `data/codes.json` (cached for a minute), and stores one empty object per tap under `orders/`, which is not readable from the web. One object per tap means simultaneous taps never overwrite each other, so no database is needed (NFR-10). `GET /order-stats` lists and counts them for admins. Taps expire after 400 days. Cost is about 1 rupee per 2,500 taps.

## Category names and renames

A category has a display name (shown everywhere, may contain `/` and `|`) and a folder (used in S3 keys and links), made from the name by `src/shared/categories.js`. The rules live only on the server; the admin console asks `GET /categories/suggest` for the resulting link while the admin types.

`data/categories.json` (private) holds display names, parents (`parents: { link: { name } }`), which parent each subcategory belongs to (`parentOf: { folder: link }`), old-folder redirects and at most one waiting change. It is changed only by the `categories` Lambda (names, parents, queuing a change) and the catalogue builder (doing it).

A waiting change is `pending: { moves: [{ from, to, photos }], after: { names, parents, parentOf }, links, by, at }`. One change can move several folders, for example when a parent is renamed and all its subcategories move with it. `after` is the state to save once every move is done, and `links` lists extra redirects without files, such as the renamed parent's own link. The older form `{ from, to, name }` from v1.0 is still read.

A rename that changes the folder runs in four steps:

1. `PUT /categories` (or a parent route) writes the change as `pending` and sends a message to the catalogue queue. From now on, uploads and photo changes in both categories are refused.
2. The catalogue builder, which never runs twice at once, sees `pending` before it lists the bucket. For each move it copies every file under `originals/`, `thumbs/`, `display/`, `share/` and `meta/` to the new folder, then deletes the old ones. If it fails half-way, the next run copies again; nothing is deleted before every copy worked.
3. It moves the photos' entries in `data/codes.json` to the new folder, so codes and cake pages stay the same, and keeps each photo's first upload time there, because a copied object gets a new date. It saves the `after` state and the redirects, clears `pending`, and saves both files before doing anything else.
4. The normal rebuild follows: `catalogue.json` gets the new `name`, its `title` and the `redirects`, and cake pages are rewritten with the new back link.

Redirects are kept forever and shortened (a→b then b→c gives a→c). A folder that holds photos again wins over a redirect. The public site follows a redirect when an old `#folder` link is opened and replaces the address without adding a history entry. Moved files stay recoverable through S3 versioning for 30 days.

## Parent categories and subcategories

There are 2 levels at most (FR-46). A parent holds subcategories only; it has no folder of its own in S3, only an entry in `data/categories.json`. A subcategory is a normal category whose folder is made from both names (`birthday-cakes-kids`), so photos, codes and cake pages work exactly as before. This choice keeps S3 keys flat (`originals/<folder>/<id>.<ext>`), so nothing that lists or validates keys had to change.

- Moving a subcategory to another parent, renaming a parent, and "Move into a subcategory" (`POST /categories/nest`) change folders, so they go through the waiting-change steps above. Removing a parent usually changes no folder.
- The builder adds `parent` to each category in `catalogue.json` and a `parents` list built by `buildParents` in `src/shared/categories.js`: only parents whose subcategories hold photos, sorted by title, each with its subcategories sorted by title.
- The public site shows parents and categories without a parent on the home page, a parent's subcategories at `/#<parent link>`, and links each subcategory back to its parent. A parent's link is never treated as an old link to redirect.
- Cake pages show the path "Parent › Child" (`pathOf`).

## Photo shrinking and zip import

Both run in the admin console's browser; the server only sees normal uploads (FR-49 to FR-52).

- **Shrinking** (`shrinkImage` in `site/admin/admin.js`): the photo is decoded with `createImageBitmap` (camera orientation applied), drawn on a canvas at most 2,500 pixels on the longest side, and saved as JPEG or WebP at quality 0.9, lowered if needed to fit 10 MB. Photos that are already small enough are sent unchanged. Every upload then saves its details file with `originalName`.
- **Reading the zip** (`site/admin/bulk.js`): only the central directory at the end of the file is read first. Each photo is then read with `Blob.slice` and unpacked with the browser's `DecompressionStream('deflate-raw')`, and its CRC-32 is checked. A 2 GB zip therefore needs only a few MB of memory, and no third-party library or CSP change is needed. Zip64, UTF-8 names (flagged or not) and code page 437 names are read.
- **Plan** (`planImport`): folders become parents and categories by name; existing ones are matched, never renamed. New folders get their links from `GET /categories/suggest` (with `parentName` for parents that do not exist yet), so the browser never makes folder names itself. Duplicates come from `GET /photos?names=1` for each existing category.
- **Import** (`site/admin/admin-import.js`): new parents are created first (`POST /parents`). Then 3 photos at a time are unpacked, shrunk, uploaded with a presigned POST and given their details. A new category is named and put under its parent (`PUT /categories`) as soon as it holds its first photo. Afterwards the console polls `catalogue.json` for the cake codes and offers the results CSV.
- **Why in the browser:** a server-side import would need the whole zip in S3, a Lambda with enough memory and time for 2 GB, and a job status API. In the browser, each photo goes through the same tested path as a normal upload, and the shop's own computer does the shrinking.

## Category priority

Admins give a category or parent a priority from 1 (first) to 5 (normal), optionally for a fixed or yearly period (FR-53, FR-54).

- **Stored** in `data/categories.json` as `priority: { "<folder or link>": { level, from?, until?, yearly? } }`. Normal (5) is stored as nothing. The `categories` Lambda checks values with `cleanPriority` and moves them with their category on every rename, move, merge or parent removal, as part of the same waiting change.
- **Published** by the catalogue builder on each category and parent in `catalogue.json`.
- **Sorted in the browser** by `site/priority.js`, which both the public site and the admin console load. It works out today's date in the shop's time zone (`timeZone` in `config.js`, from the customer file, default Asia/Kolkata), checks each period, and sorts priority 1 to 4 first and the rest A to Z.
- **Why in the browser:** a period must start at midnight. If the builder sorted the cards, it would need a scheduled job every night and a rebuild at each boundary. In the browser the order is always right for today, with no job and no cost. The catalogue does not change when a period starts or ends.

## Search engines

The public site is one page that draws its views with JavaScript, but search engines and link previews need real HTML (FR-55 to FR-57).

- `src/shared/seo.js` makes the home page tags (title, description, canonical, link-preview tags and schema.org `Bakery` data), `robots.txt` and `sitemap.xml`. `src/shared/cakepage.js` adds schema.org `Product` data to cakes with a price. JSON-LD is a data block that browsers do not run, so the strict CSP still allows no inline code.
- The catalogue builder writes all three files, only when their content changed, and clears them from the CloudFront cache. It fills the home page between the `<!-- seo:start -->` and `<!-- seo:end -->` markers of `site/index.html`, so it can run again on its own output.
- It runs when photos change, when `site/branding.json` is saved (an S3 notification to the same queue), and after every deploy: the deploy uploads the repo's `index.html`, which has default tags, and `deploy.ps1` then sends a message to the queue so the builder writes them back within seconds.
- `app.js` keeps the title written into the page for the home view, and takes the business name for WhatsApp messages from `og:site_name` until `branding.json` has loaded.
- Category views use `#` links and are not separate pages for search engines. Static category pages are possible later in the same way as cake pages (see `docs/SEO-SETUP.md`).
