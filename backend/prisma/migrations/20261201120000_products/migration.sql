-- Products are now stored here (pushed by S-One via POST /api/integrations/products)
-- instead of being read from the S-One API on every start.

CREATE TABLE "products" (
    "id" VARCHAR(64) NOT NULL,
    "name" VARCHAR(300) NOT NULL,
    "sku" VARCHAR(120),
    "category" VARCHAR(120) NOT NULL DEFAULT 'Other',
    "brand" VARCHAR(120),
    "description" TEXT,
    "unit" VARCHAR(40),
    "price" DECIMAL(12,2),
    "gst_percent" DECIMAL(5,2),
    "image_count" INTEGER NOT NULL DEFAULT 0,
    "images_hash" VARCHAR(40),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "product_images" (
    "id" TEXT NOT NULL,
    "product_id" VARCHAR(64) NOT NULL,
    "media_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "products_category_idx" ON "products"("category");
CREATE INDEX "products_name_idx" ON "products"("name");
CREATE UNIQUE INDEX "product_images_media_id_key" ON "product_images"("media_id");
CREATE UNIQUE INDEX "product_images_product_id_position_key" ON "product_images"("product_id", "position");

ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
