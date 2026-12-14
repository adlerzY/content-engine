# FreshRSS و Miniflux

FreshRSS و Miniflux reader و مدیریت‌کنندهٔ feed هستند. News Desk خودش ingest، dedup، queue و workflow دارد. هیچ‌کدام جایگزین کامل محصول نیستند.

## FreshRSS

مخزن: https://github.com/FreshRSS/FreshRSS

نمونه: مشتری FreshRSS از قبل دارد. adapter خبرهای جدید را با API key خودش می‌خواند، cursor را ذخیره می‌کند و itemها را به مدل استاندارد تبدیل می‌کند. externalId برای dedup استفاده شود.

## Miniflux

مخزن: https://github.com/miniflux/v2

نمونه: مشتری آدرس نصب و API key را می‌دهد. dry-run اتصال را بررسی می‌کند و تعداد itemهای جدید را نشان می‌دهد. پس از تأیید، خبرها وارد pipeline می‌شوند.

## قواعد

- API و license جاری را بررسی کن.
- secret در workspace مشتری ذخیره و رمزگذاری شود.
- cursor به ازای اتصال ذخیره شود.
- polling منصفانه و محدود باشد.
- نصب مشتری به سرویس میزبان وابسته نشود.
- این readerها برای اجرای News Desk الزامی نشوند.
