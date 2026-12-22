# Glazed user guide

For shop owners and staff who manage the cake catalogue. No technical knowledge is needed.

- **Your website:** for Raasa Bake, https://raasabake.com
- **Admin console:** the same address with `/admin` at the end, for example https://raasabake.com/admin

There are two kinds of accounts:

| Account | Can do |
|---|---|
| **Admin** (shop staff) | Upload photos, add cake details, mark cakes sold out, manage categories, see order taps, delete photos |
| **Super admin** (product owner) | Everything an admin can do, plus change the website's look (Branding) and add or remove admins (Users) |

## 1. Signing in

1. You get an email from `no-reply@verificationemail.com` with a temporary password. Check spam if you do not see it. It works for 7 days.
2. Open the admin console and sign in with your email and the temporary password.
3. Choose your own password: at least 12 characters, with an uppercase letter, a lowercase letter and a number.
4. You stay signed in on that device for up to 30 days. Press **Sign out** on shared computers.

If the temporary password has expired, ask your super admin to send a new one.

## 2. Uploading photos

1. Under **Upload photos**, pick a **Category**:
   - **Existing:** choose it from the list.
   - **New:** type its name, for example `Eggless / Jain | Kids`. Below the box you see the web link it will get. Names can be up to 40 characters with letters (Hindi and Marathi too), digits, spaces and `/ | & - ' ( ) , .`
   - **Parent category** (optional, for a new category): put it under a parent such as "Birthday Cakes", or choose **+ New parent category…** and type the parent's name. See section 5.
2. Drag photos onto the box, or press **Choose photos**. JPEG, PNG or WebP, up to 50 MB each. You can choose many at once. Large photos are made smaller (2,500 pixels on the longest side) before they are sent; they still look sharp on any screen and upload much faster.
3. Each photo appears as a card with a preview. You can fill in, all optional:
   - **Cake name**, for example "Chocolate truffle cake"
   - **Price in ₹**, whole rupees, for example `1200` or `1,200`
   - **Price note**, for example "per kg" or "onwards" (only with a price)
   - **Description**, up to 1,000 characters; the counter shows how many you have used
4. Press **Remove** on a card you do not want, then **Upload N photos**.
5. Each card shows its progress. When done it says "Live on the website as RB-0019", which is the cake's code. This takes about 30 seconds.

A file that is too large or not a photo is marked in red and skipped. A wrong price stops the upload before anything is sent, so you can fix it.

## 2a. Importing a zip

For many photos at once, with their names and prices, open **Import zip**.

1. Put the photos in folders named after their categories. For categories inside a parent, put those folders in a folder named after the parent:
   ```
   cakes.zip
   ├─ cakes.csv            (optional)
   ├─ Wedding Cakes/       three-tier.jpg, rose-gold.jpg
   └─ Birthday Cakes/
      ├─ Kids/             unicorn.jpg
      └─ Adults/           truffle.jpg
   ```
   A folder holds either photos or category folders, not both. Folder names follow the same rules as category names. Folders with the name of an existing category add to it.
2. Optional: press **Download CSV template**, open it in Excel, and fill in one line per photo: `file` (the photo's path in the zip, for example `Birthday Cakes/Kids/unicorn.jpg`, or just `unicorn.jpg` if no other photo has that name), `name`, `price`, `price_note`, `description`, `sold_out` (yes or no). Save it with **File > Save As > CSV UTF-8 (Comma delimited)**, so ₹ and Hindi or Marathi text come out right, and put it at the top of the zip.
3. Make the zip (on Windows: right-click the folder > **Send to > Compressed (zipped) folder**; on a Mac: right-click > **Compress**).
4. Press **Choose zip file**. The review shows each category, how many photos go in, what is new, and every problem, for example a photo not in a folder, a HEIC photo or a CSV line for a file that is not in the zip.
5. If a photo with the same file name is already in that category, the review offers to skip it, so importing the same zip twice does not make copies.
6. Press **Import N photos** and keep the page open. **Stop** finishes the photos in progress and stops. When it is done, **Retry failed** tries the failed ones again.
7. Press **Download results** to get a list of every file with its new cake code, for example to update your price list.

Up to 1,000 photos and 2 GB per zip. A computer is best for large zips. `samples/bulk-import-sample.zip` in the project is a small example.

## 3. Cake details

Every photo in the **Photos** list has buttons:

- **Edit details:** change the name, price, price note and description, or tick **Sold out**. Clearing every field removes the details.
- **Mark sold out / Mark available:** one click. A sold-out cake stays on the website with the label "Sold out", but visitors cannot press Order for it.
- **Delete:** removes the photo after you confirm. A category disappears when its last photo is deleted.

Changes show on the website within about 30 seconds.

## 4. Cake codes

Every cake gets a code such as `RB-0012` when it goes live. The code:

- never changes, even if you rename its category or change its details
- is shown to visitors under the photo and on the cake's own page
- is never given to another cake, even after the cake is deleted, so old WhatsApp messages never point to the wrong cake

When a customer asks about a cake, type its code (or just `0012`) or part of its name in the **Find by code or name** box above the photo list.

## 5. Categories

Categories can be grouped under a **parent category**, for example "Birthday Cakes" with "Kids" and "Adults". There are only these 2 levels. A parent holds categories, not photos.

### The Categories tab
Open **Categories** at the top. It shows each parent with its categories, then the categories without a parent, all in A to Z order.

- **New parent category:** type a name and press **Create**. It appears on the website once one of its categories has photos.
- **Rename / move:** rename a category, or choose another **Parent category** (or "No parent") to move it.
- **Move into a subcategory:** for a category without a parent. It becomes a parent with the same name and link, and its photos move into a new category inside it, "Classic" unless you type another name. Use this when a category has grown and you want to split it.
- **Rename** a parent: its categories move with it. Old links keep working.
- **Remove** a parent: no photos are deleted. Its categories become normal categories named "Parent / Child", for example "Birthday Cakes / Kids".

While photos move (up to a minute), the buttons wait and a message says so.

### Priority: which categories show first
The home page normally shows its cards A to Z. To show some first, for example New Year cakes in December, give them a **priority**:

1. In the **Categories** tab press **Priority** on the category (or on a parent).
2. Choose **1** (shown first) to **4**. **5** is normal.
3. Optional: tick **Only during a period** and choose the dates.
   - Tick **Repeat every year** for dates that are the same each year, such as New Year (15 Dec to 5 Jan) or Valentine's Day (1 to 14 Feb). You choose day and month once; it repeats.
   - Leave it unticked for festivals that move, such as Diwali or Holi, and choose the dates with their year.
4. Press **Save**. The website shows the new order within about 30 seconds.

Cards with priority 1 come first, then 2, 3 and 4; all others follow A to Z. Outside its period a category goes back to its normal place by itself, at midnight India time. **Reset to normal** removes a priority.

At the top of the Categories tab, **Home page order today** shows the order visitors see now. Categories inside a parent follow the same rule on the parent's page.

### Renaming
1. In the Categories tab press **Rename / move** on the category. Or, in the photo list, choose the category in the category filter and press **Rename category**.
2. Type the new name and press **Save**.

- If only the wording changes (for example "Wedding cake" to "Wedding Cake"), it is done at once.
- If the web link changes, the photos move to the new place. This takes up to a minute; while it runs, uploads and changes in that category wait. Cake codes, cake pages and details stay the same, and old links to the category keep working.

### Merging
Renaming a category to the name of another existing category merges the two. You are shown how many photos each has and must confirm. A merge cannot be split again from the console.

## 6. Order taps

Each photo card shows **Order taps**, for example "Order taps: 14 (3 in 30 days)". This is how often visitors pressed **Order on WhatsApp** for that cake. Choose **Most order taps** in the sort list to see the most popular cakes first.

- Only admins see these numbers.
- A tap means someone opened WhatsApp to you, not that they placed an order.
- One visitor pressing several times in one visit counts once.

## 7. What visitors see

- **Home page:** one card per parent category and per category without a parent, A to Z.
- **Parent category:** one card per category inside it, A to Z. Each category page has a link back to its parent.
- **Category:** a grid of photos with name, price and code. Tapping a photo opens it large with the description and two buttons:
  - **Order on WhatsApp** opens WhatsApp with a message to your shop: "Hi Raasa Bake, I'd like to order this cake: Chocolate Truffle (RB-0002)" and a link to the cake. The customer only presses send.
  - **Share** sends the cake's link to anyone, using the phone's share menu.
- **Cake page:** every cake has its own page, for example https://raasabake.com/cake/RB-0002/. When shared on WhatsApp, the chat shows the cake's photo and name.

## 8. Super admins: Branding

Open the **Branding** tab to change, without any technical help:

- business name, tagline, logo, favicon, hero image and text
- four colours and two fonts
- phone, **WhatsApp number** (where Order messages go; include `+91`), email, address and footer text

A preview shows the result while you edit. If text would be hard to read, the editor warns you. **Reset to defaults** and **Undo changes** fill the form without saving. Press **Save**; visitors see the change within about a minute.

## 8a. Super admins: Search engines

The **Branding** tab has a **Search engines** section:

- **Search title** and **Search description**: what Google shows for the home page. Leave them empty to use the business name, tagline and area.
- **Area served**, for example "Pune".
- **Google Business Profile link**.

The address, phone (or WhatsApp number) and email from Branding are also given to search engines, so keep them exactly as on the Google Business Profile. Changes reach the website within about a minute; Google picks them up over the following days. Setting up Google Search Console and the Business Profile is described in `docs/SEO-SETUP.md`.

## 9. Super admins: Users

Open the **Users** tab to:

- **Add admin:** type an email; Cognito sends the invitation with a temporary password.
- **Disable / Enable:** a disabled admin is signed out and cannot sign in.
- **Delete:** removes the account; their photos stay.

Super admin accounts are shown but can only be changed by the product owner.

## Tips and problems

| Problem | What to do |
|---|---|
| The website still shows the old version | Wait a minute, then refresh. On a computer press Ctrl+F5 |
| A new photo shows "Processing…" | It is being prepared; it appears within about 30 seconds |
| "This category is being renamed" | Wait a minute and try again |
| The import says the CSV is not UTF-8 | In Excel use File > Save As > "CSV UTF-8 (Comma delimited)", make the zip again |
| A HEIC photo is not imported | On the iPhone choose Settings > Camera > Formats > Most Compatible, or export the photos as JPEG |
| Forgot password | Ask the super admin to delete and re-add your account, which sends a new invitation. There is no "forgot password" link yet |
| `https://…/admin` shows an error | Use `https://…/admin/` with the slash, or refresh; the short form redirects |
| The Order button is missing | The cake is sold out, or no WhatsApp number is set in Branding |
| Which version is running? | The bottom of every admin page shows it, for example "Glazed 1.2.0". Point at the "i" next to it to see the commit and deploy time. Quote them when you report a problem |

Deleted photos can be recovered by the product owner within 30 days.
