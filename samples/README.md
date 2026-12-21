# Sample zip for the Import tab

`bulk-import-sample.zip` shows the layout that **Import zip** in the admin console expects (FR-50). It is made by `node scripts/make-sample-zip.js`.

```
bulk-import-sample.zip
├─ cakes.csv                              cake details
├─ Birthday Cakes/                        a parent category
│  ├─ Kids/                               its categories
│  │  ├─ unicorn-cake.png
│  │  └─ cartoon-cake.png
│  └─ Adults/
│     └─ chocolate-truffle.png
├─ Wedding Cakes/                         a category
│  └─ three-tier-white.png                3200 × 2400, shrunk to 2500 × 1875 before upload
└─ Indian Fusion/
   └─ rasmalai-cake.png                   Hindi name and description in the CSV
```

`cakes.csv` uses every column: `file, name, price, price_note, description, sold_out`. It shows:

- the full path in `file` (`Birthday Cakes/Kids/unicorn-cake.png`) and the short form (`three-tier-white.png`, allowed because that name is used only once)
- prices written as `1200`, `"1,400"` and `₹950`
- a description with a comma and one with a line break, both in quotes
- `sold_out` as `yes`, `no` or empty
- Hindi text, which needs the file saved as **CSV UTF-8**

Importing it creates real categories and uses real cake codes. On a live shop, rename the folders first or delete the photos afterwards.

# Test zips

`bulk-import-test.zip` is for trying the import by hand. It holds good photos plus one case of every problem the review must report. All folders start with "Test", so the results are easy to find and delete. The unit test `tests/bulk.test.js` checks that it gives exactly this review.

**Review:** 6 photos in 4 categories (4 new categories, 1 new parent). Details from cakes.csv for 5 photos. 1 other file is not photos and will be skipped.

| Imported | Category | What it shows |
|---|---|---|
| `test-unicorn.png` | Test Birthday › Test Kids | CSV line with the full path |
| `test-rainbow.png` | Test Birthday › Test Kids | CSV line with the file name only, price `"1,350"`, a description with a line break |
| `test-no-details.png` | Test Birthday › Test Kids | no CSV line, so no name or price |
| `test-truffle.png` | Test Birthday › Test Adults | price `₹950`, sold out |
| `test-large.png` | Test Wedding | 4000 × 3000, stored as 2500 × 1875 |
| `test-hindi.png` | Test Fusion | Hindi name and description |

| Not imported (shown as problems) | Why |
|---|---|
| `test-loose-photo.png` | not in a folder |
| `Test Wedding/test-iphone.heic` | HEIC is not supported |
| `Test Birthday/test-in-parent-folder.png` | "Test Birthday" has subfolders, so it is a parent and cannot hold photos |
| `Test Deep/Level 2/Level 3/test-too-deep.png` | more than 2 folder levels |
| `Test Fusion/test-bad-price.png` | its CSV line has the price "twelve hundred" |
| CSV line 8 | `test-not-in-zip.png` is not in the zip (a warning) |

`notes.txt` is counted as skipped. `__MACOSX/…` and `Thumbs.db` are skipped without a message.

**Things to try with it:**

1. Import it. Each of the 6 photos gets a code, and **Download results** lists them with the 5 problems.
2. On the website, "Test Birthday" is one card with "Test Adults" and "Test Kids" inside it.
3. Import the same zip again. The review offers to skip the 6 photos already uploaded, so the button says "Import 0 photos".
4. Import `bulk-import-test-ansi-csv.zip`. Its CSV was saved as plain "CSV" (not UTF-8), so the import stops and explains how to save it as CSV UTF-8.
5. Clean up: delete the test photos in the Photos tab (each Test category disappears with its last photo), then remove the "Test Birthday" parent in the Categories tab.
