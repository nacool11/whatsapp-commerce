-- Example catalogue. Replace names, prices (in paise: 49900 = ₹499), stock and image URLs with your own.
-- Image URLs must be public (Supabase Storage public bucket works).

with p as (
  insert into products (name, description, price_paise, image_urls)
  values ('[PRODUCT NAME]', '[Notes, longevity, mood: what the bot may tell customers]', 49900,
          array['https://[your-project].supabase.co/storage/v1/object/public/products/[image].jpg'])
  returning id
)
insert into variants (product_id, label, price_paise, stock, sku)
select id, '10 ml', null, 20, '[SKU-10]' from p
union all
select id, '50 ml', 149900, 10, '[SKU-50]' from p;
