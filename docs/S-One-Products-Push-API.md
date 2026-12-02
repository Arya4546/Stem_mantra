# STEMmantra Products Push API — Integration Guide for S-One

**Audience:** the S-One developer.
**Purpose:** S-One sends its product catalogue to the STEMmantra website, which stores it and shows it on the public Products page: https://www.stemmantra.com/products

Until now our website pulled products from the S-One `products.php` API. **That is switched off.** From now on **S-One pushes** products to us. This document is everything needed to build that.

---

## 1. At a glance

| | |
|---|---|
| Base URL | `https://www.stemmantra.com/api/integrations/products` |
| Auth | Header `X-API-Key: <key>` (we give you the key privately) |
| Format | JSON, `Content-Type: application/json`, UTF-8 |
| Create / update | `POST /api/integrations/products` |
| Delete one | `DELETE /api/integrations/products/{id}` |
| Delete several | `POST /api/integrations/products/delete` |
| Batch size | up to **50** products per request (about **10** when sending images) |
| Request size | up to **19 MB** |
| Idempotent | Yes. Sending the same data again is safe and does nothing |

Typical flow:

1. **First time:** send the whole catalogue in batches (section 7).
2. **After that:** send a product whenever it is created or edited in S-One.
3. **When a product is removed or should stop being shown:** call delete.

---

## 2. Authentication

Every request must carry the key in a header:

```
X-API-Key: <your-key>
```

- The key is a 64-character secret. Keep it on the S-One **server** only. Never put it in browser JavaScript, a mobile app or a public repository.
- Missing or wrong key → `401`.
- The endpoint is not enabled on our side until the key is configured → `503` with the message `Product import is not configured on this server.`
- Too many **wrong** keys from one IP (30 per 15 minutes) → `429`. Correct requests are not counted against this limit.
- To rotate the key, ask us for a new one. The old one stops working when we switch.

Use HTTPS only.

---

## 3. Create or update products

`POST https://www.stemmantra.com/api/integrations/products`

A product is created if its `id` is new, otherwise updated. `id` is **your** product id. It is also what appears in public links (`https://www.stemmantra.com/products?p=<id>`), so keep it stable and never reuse an id for a different product.

### 3.1 Request body

Either an object with a `products` array (1 to 50 items):

```json
{
  "products": [
    {
      "id": "101",
      "name": "Arduino Uno R3",
      "sku": "ARD-UNO-R3",
      "category": "Development Boards",
      "brand": "Arduino",
      "description": "ATmega328P based microcontroller board with USB cable.",
      "unit": "pcs",
      "sellingPrice": 650.5,
      "gstPercent": 18,
      "images": [
        "data:image/jpeg;base64,/9j/4AAQSkZJRg...",
        "https://one.stemmantra.com/uploads/products/101-2.jpg"
      ]
    }
  ]
}
```

or **one product object** directly (same fields, no `products` wrapper):

```json
{ "id": "101", "name": "Arduino Uno R3", "category": "Development Boards", "sellingPrice": 650.5 }
```

The page format of the old S-One API (`{ "ok": true, "products": [...], "nextCursor": ... }`) is accepted as is. Extra top-level keys such as `ok` and `nextCursor` are ignored. Unknown fields inside a product are ignored too.

### 3.2 Product fields

| Field | Type | Required | Rules |
|---|---|---|---|
| `id` | string or number | **Yes** | 1–64 characters: letters, digits, `-`, `_` only (no spaces or other symbols). Numbers are converted to text (`101` = `"101"`). |
| `name` | string | **Yes** | 1–300 characters. Leading and trailing spaces are removed. |
| `sku` | string \| null | No | Max 120 characters. |
| `category` | string \| null | No | Max 120 characters. Empty or missing → shown under **"Other"**. The site builds its category filter from this field, so keep spelling consistent (`"Sensors"` and `"sensors"` are different categories). |
| `brand` | string \| null | No | Max 120 characters. |
| `description` | string \| null | No | Max 20,000 characters. Plain text. HTML is shown as text, not rendered. |
| `unit` | string \| null | No | Max 40 characters, e.g. `pcs`, `set`, `kit`. |
| `sellingPrice` | number \| numeric string \| null | No | Selling price in **INR**, between 0 and 9,999,999,999. Rounded to 2 decimals. `null`, missing or `""` means "no price". |
| `gstPercent` | number \| numeric string \| null | No | 0 to 100, rounded to 2 decimals. |
| `images` | array of strings \| null | No | See section 3.3. |

**Important behaviour:**

- **Every field except `images` is replaced by what you send.** A field you leave out is cleared, not kept. Always send the full product, not only the changed field.
- **Never send** purchase price, stock quantity, supplier or any other internal data. We don't have fields for them. Anything not listed above is ignored and not stored.
- Whether the public site shows `sellingPrice` and `gstPercent` is a setting on our side. Send them in any case.

### 3.3 Images

`images` is a list of image sources. Each item is one of:

1. **A base64 data URL:** `data:image/<type>;base64,<data>`
   - `<type>` is `png`, `jpeg`, `jpg`, `webp`, `gif` or `avif`.
   - No line breaks are needed. Whitespace is tolerated.
2. **An https URL** that we download.
   - Only on hosts we allow. Currently **`one.stemmantra.com`**. Tell us if you need another host.
   - Must be `https://`. Redirects are **not** followed. The URL must answer `200` directly.
   - Download time limit is 30 seconds.

Rules:

- Each image must be **12 MB or smaller** and at least 16×16 pixels.
- **Only the first 3** images of a product are used (up to 10 may be sent, the rest are ignored). The first image is the main picture.
- We convert each image to WebP (max 1100 px on the longest side) and strip metadata, so any quality above about 1200 px is wasted bandwidth.
- Whether to send `images`:

| You send | Result |
|---|---|
| `images` **missing** | Stored images are **kept** as they are |
| `"images": []` or `null` | All stored images are **removed** |
| `"images": [ … ]` | Replaced by this list, in this order |
| Same list as last time | Nothing is re-processed (cheap) |

- The list is compared by its content, so **a URL whose picture changed but whose URL string stayed the same is not noticed**. Change the URL (for example add `?v=2`) or send the picture as base64 when you replace it.
- If one image fails (bad file, not an allowed host, download error), the product is **still saved**, the good images are kept, and the problem is returned in that product's `errors`. Fix it and send the product again, and the images are retried.

**Tip:** to keep requests small and fast, prefer https URLs on `one.stemmantra.com` for images, or resize images to about 1200 px before base64-encoding.

### 3.4 Response

HTTP `200` with a result for every product:

```json
{
  "success": true,
  "message": "OK",
  "data": {
    "received": 3,
    "created": 1,
    "updated": 1,
    "unchanged": 0,
    "failed": 1,
    "results": [
      { "id": "101", "status": "created" },
      { "id": "102", "status": "updated", "errors": ["images[1]: image download answered HTTP 404"] },
      { "id": "bad id!", "status": "failed", "errors": ["products[2].id: id may only contain letters, digits, \"-\" and \"_\" (max 64)"] }
    ]
  }
}
```

| `status` | Meaning |
|---|---|
| `created` | New product saved |
| `updated` | Existing product changed |
| `unchanged` | Same data as already stored. Nothing was written |
| `failed` | Not saved. `errors` says why. Fix the data and send it again |

- `message` is `"Some products were not saved"` when `failed > 0`. **Always check `data.failed` and the per-item `results`**, not just the HTTP code.
- A product with status `created` or `updated` may still have `errors` about images (see 3.3).
- If the same `id` appears twice in one request, the **last one wins** and one result is returned for it.
- If **no** product could be saved the HTTP status is `422` and `message` is `"No product was saved"`, but the body still has the same `data` structure with the reasons.
- Changes appear on the public website within about 1 minute (short cache).

### 3.5 Request-level errors

When the request itself is wrong, the body looks like this and **nothing** is saved:

```json
{ "success": false, "message": "Too small: expected array to have >=1 items", "data": null, "meta": { "errors": { "products": "..." } } }
```

| HTTP | When |
|---|---|
| `400` | Body is not valid JSON (`Invalid JSON body.`) |
| `401` | Missing or wrong `X-API-Key` |
| `413` | Body larger than 19 MB (`Request is too large.`). Send fewer products or smaller images |
| `422` | Body is not `{ "products": [1..50 items] }` or a single product object; more than 50 products; or no product could be saved |
| `429` | Too many wrong-key attempts, or too many requests overall from your IP (1,500 per 15 minutes). Wait and retry |
| `503` | Import not enabled (key not configured on our side) |
| `5xx` / timeout | Temporary problem on our side. Retry (section 6) |

---

## 4. Delete products

Deleting a product also deletes its images. It can be created again later by sending it again.

### 4.1 Delete one

`DELETE https://www.stemmantra.com/api/integrations/products/{id}`

```bash
curl -X DELETE https://www.stemmantra.com/api/integrations/products/101 \
  -H "X-API-Key: $KEY"
```

Response `200`:

```json
{ "success": true, "message": "OK", "data": { "deleted": ["101"] } }
```

`404` with `Product not found` if it doesn't exist (already deleted, which is safe to ignore).

### 4.2 Delete several

`POST https://www.stemmantra.com/api/integrations/products/delete`

```json
{ "ids": ["101", "102", "103"] }
```

1 to 500 ids, each following the id rules. Response `200`:

```json
{ "success": true, "message": "OK", "data": { "deleted": ["101", "102"] } }
```

`deleted` lists the ids that **existed** and were removed. Ids that don't exist are ignored (no error), so repeating the call is safe.

---

## 5. Checking what the website has

There is no private "list" endpoint. To verify a push, use the **public read API** (no key needed):

| Request | Returns |
|---|---|
| `GET https://www.stemmantra.com/api/public/products/{id}` | One product (404 if not there) |
| `GET https://www.stemmantra.com/api/public/products?q=arduino&limit=24&page=1` | Search/list. Params: `q`, `category`, `sort` (`featured`, `name`, `price-asc`, `price-desc`), `page`, `limit` (max 48) |
| `GET https://www.stemmantra.com/api/public/products/categories` | Categories with counts and total |
| `https://www.stemmantra.com/products?p={id}` | The product opened on the website |

Public results are cached for up to about 1 minute, so a change may take that long to show. The public API returns the product fields above plus `images: [{ url, thumbUrl, width, height }]`. Image paths start with `/media/…` on `www.stemmantra.com`.

---

## 6. Retries, ordering and limits

- **Retry safely.** Every call is idempotent. If you get a timeout, a network error, `429` or `5xx`, wait (for example 5 s, then 30 s, then 2 min) and send the **same** request again. Don't change the data between retries.
- **Don't retry** `400`, `401`, `413` or `422` unchanged. Fix the cause first.
- **Timeout:** use a client timeout of at least **120 seconds**. A request with images takes longer (we convert and store every image). Large requests close to 60 s can be cut by the web server, which is why batches with images should be small (about 10 products).
- **Send requests one after another**, not in parallel. Parallel sends of different products work, but one at a time is easiest to reason about and gentle on the shared server.
- **Order:** the website shows whatever was sent last for a product id. If a product is edited twice quickly, send the newest version last.
- **Rate:** a full catalogue of about 1,000 products in batches of 10–50 is fine. Don't send the full catalogue more often than needed. Send **changes** when they happen. If you want a safety net, a full re-send once a day is fine because unchanged products are skipped.

---

## 7. First load (whole catalogue)

1. Collect all products.
2. Split them into batches:
   - **50** per request if they have no `images`, or if all images are https URLs that are unchanged from before.
   - **about 10** per request with base64 images.
3. Send batch after batch. For each response, log every item whose status is `failed` or that has `errors`.
4. Fix and re-send only those products.
5. Open `https://www.stemmantra.com/products` and check the count and a few products.

If some products should no longer be on the site (they exist on our side from an earlier test), delete them (section 4).

---

## 8. Examples

### 8.1 curl: create or update one product

```bash
curl -X POST https://www.stemmantra.com/api/integrations/products \
  -H "X-API-Key: $KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "products": [{
      "id": "101",
      "name": "Arduino Uno R3",
      "sku": "ARD-UNO-R3",
      "category": "Development Boards",
      "brand": "Arduino",
      "description": "ATmega328P based board.",
      "unit": "pcs",
      "sellingPrice": 650.5,
      "gstPercent": 18,
      "images": ["https://one.stemmantra.com/uploads/products/101.jpg"]
    }]
  }'
```

### 8.2 PHP (cURL)

```php
<?php
function stemmantra_push(array $products): array {
    $ch = curl_init('https://www.stemmantra.com/api/integrations/products');
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 120,
        CURLOPT_HTTPHEADER     => [
            'Content-Type: application/json',
            'X-API-Key: ' . getenv('STEMMANTRA_API_KEY'),   // keep the key out of the code
        ],
        CURLOPT_POSTFIELDS     => json_encode(['products' => $products], JSON_UNESCAPED_UNICODE),
    ]);
    $body   = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $error  = curl_error($ch);
    curl_close($ch);

    if ($body === false) {
        return ['ok' => false, 'retry' => true, 'error' => $error];          // network error → retry
    }
    $json = json_decode($body, true);
    $retry = $status === 429 || $status >= 500;
    return ['ok' => $status === 200 && ($json['data']['failed'] ?? 1) === 0, 'retry' => $retry, 'status' => $status, 'response' => $json];
}

// Example: send products in batches of 10
foreach (array_chunk($allProducts, 10) as $batch) {
    $r = stemmantra_push($batch);
    foreach ($r['response']['data']['results'] ?? [] as $item) {
        if ($item['status'] === 'failed' || !empty($item['errors'])) {
            error_log("STEMmantra {$item['id']}: " . json_encode($item['errors']));
        }
    }
}
```

Adding an image from a file in PHP:

```php
$mime = mime_content_type($path);                       // image/jpeg, image/png …
$image = 'data:' . $mime . ';base64,' . base64_encode(file_get_contents($path));
```

### 8.3 Node.js

```js
const res = await fetch('https://www.stemmantra.com/api/integrations/products', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.STEMMANTRA_API_KEY },
  body: JSON.stringify({ products }),
  signal: AbortSignal.timeout(120_000),
});
const body = await res.json();
if (!res.ok || body.data?.failed) console.error(res.status, JSON.stringify(body.data?.results ?? body));
```

### 8.4 Delete

```bash
# one
curl -X DELETE https://www.stemmantra.com/api/integrations/products/101 -H "X-API-Key: $KEY"

# several
curl -X POST https://www.stemmantra.com/api/integrations/products/delete \
  -H "X-API-Key: $KEY" -H "Content-Type: application/json" \
  -d '{"ids":["101","102"]}'
```

---

## 9. Go-live checklist

- [ ] You received the API key privately and stored it as a server secret (not in code).
- [ ] A test push of one product returns `created`, and sending it again returns `unchanged`.
- [ ] The product opens at `https://www.stemmantra.com/products?p=<id>` within a minute.
- [ ] Product ids are stable and use only letters, digits, `-`, `_`.
- [ ] Categories are spelled consistently.
- [ ] Your code checks `data.failed` and the per-item `errors`, not only the HTTP status.
- [ ] Retries are in place for timeouts, `429` and `5xx`.
- [ ] Deleting or hiding a product in S-One calls the delete endpoint.
- [ ] No internal data (purchase price, stock, supplier) is sent.

## 10. FAQ

**What happens if I send the same product twice?** The second time it returns `unchanged` (or `updated` if something changed). It never creates a duplicate, because `id` identifies the product.

**Can I send only the price when it changes?** No. Fields not sent are cleared. Always send the complete product (images may be left out to keep them).

**Do I have to send images every time?** No. Leave `images` out and the stored ones stay. If you do send the same list again, it's detected and nothing is re-processed.

**A product disappeared from S-One. Does it disappear from the website?** Only if you call delete. Nothing is removed automatically.

**Is there a test environment?** Not at the moment. Use a clearly named test product (for example id `test-001`) and delete it afterwards. If you need a separate test environment, tell us.
