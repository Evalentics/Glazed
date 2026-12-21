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
