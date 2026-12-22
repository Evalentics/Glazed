# Extending Glazed

How to add the three most common kinds of change. Keep to the rules in `REQUIREMENTS.md` NFR-9 to NFR-11: one job per Lambda, shared logic in `src/shared/`, settings in `src/shared/config.js`, and a comment on every file and function.

Before you start: `npm install`, then `npm run lint` and `npm test` should pass. After the change, run them again, deploy with `./scripts/deploy.ps1 -Customer <name>` and check with `./scripts/check-stack.ps1 -Customer <name>`.

## Change a setting in config.js

`src/shared/config.js` holds every limit and fixed list: photo types and size, category pattern, image widths, branding text lengths, minimum contrast, font choices, group names.

1. Change the value in `config.js`.
2. If the browser must know it too, check `scripts/deploy.ps1`. It copies `photoTypes`, `photoMaxBytes`, `categoryPattern`, `assetTypes`, `assetMaxBytes` and `fontStacks` into `site/config.js`. Add the new value to the `node -e` line there if needed, and read it in the browser from `window.GLAZED_CONFIG`.
3. If a test asserts the old value, update the test.
4. Deploy. Lambdas get the new value with the stack, browsers with `config.js`.

Two values also live in `template.yaml`, because CloudFormation cannot read `config.js`: the SQS batching window (`MaximumBatchingWindowInSeconds`, documented as `batchingWindowSeconds`) and the S3 prefixes in IAM policies. Change both places together.

Example: allow photos up to 15 MB. Set `photo.maxBytes: 15 * 1024 * 1024`, update the `10 MB` assertions in `tests/`, update `docs/API.md`, deploy. The presign Lambda, the S3 upload policy and the browser check all follow automatically.

## Add a branding setting

Example: an Instagram link in the footer.

1. **Default and validation** in `src/shared/branding.js`:
   - add the field to `DEFAULTS`, for example `contact.instagram: ''`
   - add a length limit in `config.js` under `branding.maxLength`
   - read and check it in `normalize()`. Use the existing `text()`, `color()`, `font()` or `asset()` helpers; add a specific check for a URL. Unknown fields are dropped, so a field that is not in `normalize()` is never saved.
2. **Test** in `tests/branding.test.js`: one valid and one invalid value.
3. **Editor** in `site/admin/index.html`: add an input with an id such as `b-instagram`, then add `['b-instagram', 'contact.instagram']` to `FIELDS` in `site/admin/admin-branding.js`. The preview, undo, reset and save then work without more code.
4. **Display** in `site/branding.js`: show it, for example in `fillFooter()`. Build elements with `textContent`, never `innerHTML`, so saved text can never become markup.
5. **Docs**: the field table under `PUT /branding` in `docs/API.md`.

If the setting is a colour used for text, also add it to `contrastWarnings()` in `src/shared/branding.js` and `renderContrast()` in `site/admin/admin-branding.js`. The contrast formula exists in both places on purpose: the browser cannot load the Node file without a build step.

New customers get the new default on their first deploy. Existing customers get it the next time a super admin saves branding, because `normalize()` fills missing fields from the defaults.

## Add an API endpoint

Example: `GET /stats` returning photo counts, for admins.

1. **Shared logic** in `src/shared/`, as pure functions with no AWS calls, with unit tests in `tests/`.
2. **Function folder** `src/functions/stats/index.js`:

   ```js
   // GET /stats: photo counts per category for the admin console.
   const http = require('../../shared/http');
   const auth = require('../../shared/auth');

   // Returns { categories: [{ name, count }] }. Admins and super admins only (FR-9).
   exports.handler = http.handle(async (event) => {
     if (!auth.isAdmin(event)) return http.error(403, 'You do not have access to photo management');
     // ...
     return http.json(200, { categories: [] });
   });
   ```

   `http.handle` turns `http.BadRequest` into 400 and anything unexpected into a logged 500. Use `auth.isSuperAdmin` for super-admin-only routes. Dependencies beyond the AWS SDK go in `src/package.json`.
3. **Template** in `template.yaml`, next to the other functions:
   - a `AWS::Logs::LogGroup` with `RetentionInDays: 14` (NFR-8)
   - an `AWS::Serverless::Function` with `DependsOn` on that log group, `FunctionName: !Sub 'glazed-${CustomerName}-stats'`, `Handler: functions/stats/index.handler`, and a `Policies` statement with only the actions and resources it needs. Never `"*"`; `check-stack.ps1` fails on it.
   - an `HttpApi` event with `ApiId: !Ref AdminApi`. The JWT authorizer and CORS then apply automatically.
4. **Checks**: add `'stats'` to the function list in `scripts/check-stack.ps1`.
5. **Docs**: the route in `docs/API.md` and, if it changes the design, `docs/ARCHITECTURE.md`.
6. **Admin console**: call it with `GlazedAdmin.api('GET', '/stats')`, which adds the token and handles expired sessions. For a new tab, add a `data-tab` link and a `data-panel` section in `site/admin/index.html`, and register it from a new script with `GlazedAdmin.registerTab('stats', superOnly, activate)`. Load the script with `defer` after `admin.js`.

`sam validate --lint` must pass before deploying.

## Things to keep in mind

- **Content-Security-Policy** (`template.yaml`, `SecurityHeadersPolicy`): only this site's own files may run; the browser may connect only to Cognito, API Gateway and the customer's bucket. No inline scripts or `style=""` attributes; set styles from JavaScript with `el.style.setProperty()`, which the policy allows. Anything from another host (fonts, maps, analytics) needs a policy change and a review.
- **Uploading the site**: never `aws s3 sync --delete`. `catalogue.json` and `branding.json` sit next to the site files and are written by Lambdas.
- **One stack per customer**: anything customer-specific goes in `branding.json` or `customers/<name>/settings.json`, never in the shared site files.
