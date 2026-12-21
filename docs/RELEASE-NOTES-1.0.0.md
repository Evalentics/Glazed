# Glazed 1.0.0

Released 2026-12-21. First production release of Glazed, the white-label cake catalogue portal, live for Raasa Bake at https://raasabake.com.

## What Glazed does

Shops show their cakes by category on their own website. Visitors browse, open a cake, and order on WhatsApp with one tap. Shop staff manage everything from an admin console in the browser: photos, prices, sold-out status and categories. Each customer runs in its own AWS stack, with its own look, sign-in, data and web address.

## Highlights

- **Order on WhatsApp.** Every cake has a permanent code (`RB-0012`) and its own page. The Order button opens a chat with the shop with the cake's name, code and link already written. Shared links show the cake's photo in WhatsApp.
- **Fast catalogue updates.** Upload many photos at once, with name, price and description per photo. They are live in about 30 seconds, with thumbnails and large images made automatically.
- **Sold out and order taps.** One click hides the Order button for a cake. Admins see how often each cake's Order button was pressed and can sort by it.
- **Categories that can change.** Names may contain `/` and `|`. Renaming or merging a category moves its photos automatically and keeps cake codes, cake pages and old links working.
- **Branding without code.** Super admins change logo, colours, fonts, texts and contact details with a live preview and a readability check.
- **Secure by default.** Private storage behind CloudFront, strict Content-Security-Policy, Cognito sign-in, least-privilege roles, rate-limited public endpoint, no personal data stored for order taps.

## Documentation

| For | Read |
|---|---|
| Shop owners and staff | [User guide](USER_GUIDE.md) |
| Developers and operators | [README](../README.md), [Architecture](ARCHITECTURE.md), [API](API.md) |
| Adding a new customer | [Add a customer](ADD-A-CUSTOMER.md) |
| Changing the product | [Extending](EXTENDING.md), [Handover](HANDOVER.md) |
| Requirements and status | [Requirements](../REQUIREMENTS.md) (FR-1 to FR-45, NFR-1 to NFR-15), [Tasks](../TASKS.md) |

## Install or update

```
aws sso login --profile AdministratorAccess-897768184156
./scripts/deploy.ps1 -Customer <name>
./scripts/check-stack.ps1 -Customer <name>
```

A new customer needs a settings file in `customers/` first; see [Add a customer](ADD-A-CUSTOMER.md). Choose `codePrefix` before the first deploy and do not change it later.

## Verification

- 69 unit tests pass (`npm test`); lint is clean.
- Every milestone was checked end to end on the live Raasa Bake stack with the scripts in `tests/e2e/`.
- `scripts/check-stack.ps1`: all 24 security and operations checks pass.

## Cost

About ₹25 to ₹160 a month per customer at up to 10,000 page views and 2,000 photos, well under the USD 5 target.

## Known limitations

- No "forgot password" link. An admin who forgets their password is deleted and re-added by a super admin, which sends a new invitation.
- No undo for a category rename or merge. A rename can be reversed by renaming back; a merge cannot be split from the console. Moved files stay recoverable through S3 versioning for 30 days.
- New photos take about 20 to 30 seconds to appear, at the edge of the 30-second target (FR-24, accepted).
- If two admins edit the same cake within about 30 seconds, the second may start from slightly old details.
- Order taps count button presses, not confirmed orders.
- iPhone HEIC photos are not accepted; JPEG, PNG and WebP are.
- Cognito's built-in email sends about 50 messages a day, enough for a few admins.
- Live tests run on the Raasa Bake stack and use up cake codes, so real cake numbers have gaps.
