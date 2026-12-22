# Search engine setup (Step 3)

The website already gives search engines what they need (FR-55 to FR-57): a home page title and description, the shop's details as schema.org `Bakery` data, `Product` data with price and stock on every cake page that has a price, `robots.txt` and `sitemap.xml`. These steps connect it to Google. They are done once, outside the code, by the shop or by Evalentics. Written for Raasa Bake; for another customer use its domain.

## 1. Google Search Console (about 15 minutes, then a day of waiting)

Search Console tells Google about the site and shows which searches bring visitors.

1. Open https://search.google.com/search-console with the shop's Google account (the one that owns the Business Profile is best).
2. **Add property > Domain**, type `raasabake.com`, and copy the `TXT` record Google shows (it starts with `google-site-verification=`).
3. At the domain's DNS provider (the same place where the certificate's CNAME records were added), add a **TXT** record for the bare domain (`@` or empty name) with that value. Keep the existing records.
4. Back in Search Console press **Verify**. If it fails, wait an hour (DNS takes time) and try again.
5. **Sitemaps**: enter `sitemap.xml` and press **Submit**. The status should become "Success". The catalogue builder keeps the file up to date; it never needs submitting again.
6. **URL inspection**: paste `https://raasabake.com/` and press **Request indexing**. Do the same for two or three cake pages, for example `https://raasabake.com/cake/RB-0034/`.

If you choose a **URL prefix** property (`https://raasabake.com/`) instead, Google can also verify with an HTML file: put it in `customers/raasa-bake/site/` and deploy, and it is served at `https://raasabake.com/<file name>`. Raasa Bake's file `googlef9a862e3a68e6841.html` is there. Keep the file; Google checks it again from time to time.

A domain property covers `www.raasabake.com` and `raasabake.com` together. The admin console is excluded by `robots.txt` and marked `noindex`.

## 2. Google Business Profile (about 30 minutes)

For searches such as "cake shop near me" or "cakes in Chinchwad", Google shows Business Profiles on the map before websites. The profile and the website must agree, because Google compares them.

- [ ] **Website**: `https://raasabake.com`.
- [ ] **Name**: exactly `Raasa Bake`, the same as the business name in Branding.
- [ ] **Address**: exactly the same text as **Address** in the Branding tab. Tip: tidy it in both places to `Shop No. 2 & 3, Prem Sagar Apartment, Shridharnagar, Chinchwad, Pimpri-Chinchwad, Maharashtra 411033` (the Branding text has "2 &3" without a space).
- [ ] **Phone**: the website gives search engines the **Phone** from Branding, or the WhatsApp number `+91 93562 26488` when Phone is empty. If the profile shows a different number, enter that number as **Phone** in Branding.
- [ ] **Categories**: primary "Cake shop", additional "Bakery" and "Dessert shop".
- [ ] **Service area**: Pune and Pimpri-Chinchwad, if the shop delivers.
- [ ] **Hours**, including special hours for festivals.
- [ ] **Photos**: logo, shop front, and 10 or more cake photos. Add new ones every month.
- [ ] **Products**: add best sellers with a price and the link to their cake page, for example `https://raasabake.com/cake/RB-0034/`.
- [ ] **Posts**: a short post for each festival ("New Year cakes, order by 30 Dec") with a link to the website.
- [ ] **Reviews**: after each order, send the customer the profile's "Ask for reviews" link on WhatsApp, and reply to every review.
- [ ] Set **Search engines > Google Business Profile link** in the Branding tab to the profile's share link (done for Raasa Bake: `https://share.google/rN7wRLdYb3ogh8Ned`).

## 3. Check the result

- **Rich Results Test**: https://search.google.com/test/rich-results with `https://raasabake.com/` (should find "Local business") and a cake page (should find "Product snippets"). Warnings about optional fields such as reviews are fine.
- After 1 to 2 weeks in Search Console: **Pages** shows which pages are indexed; **Performance** shows the searches people used.
- Optional: in **Bing Webmaster Tools** (https://www.bing.com/webmasters) choose **Import from Google Search Console**. That also covers DuckDuckGo and Yahoo.

## 4. Habits that help

- Give every cake a real **name** and a **description** with the flavour, size and occasion; that is what Google reads. "Six Month Birthday Cake, vanilla, 1 kg" beats an empty name.
- Mention the area now and then, for example "delivered in Chinchwad and Pune".
- Use **Priority** for festival categories, so the home page leads with what people are searching for that month.

## 5. Later: category pages (Step 2)

Category links use `#` (for example `/#kids-birthday`), which search engines treat as the home page, so a category cannot rank on its own for searches such as "birthday cakes in Pune". After 4 to 8 weeks, look at **Performance** in Search Console. If people search for category words and the site does not appear for them, or the shop has several well-filled categories, build static category pages (Step 2 in the M14 plan, about a day).
