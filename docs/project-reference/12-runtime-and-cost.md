# Runtime و هزینه

## معماری نمونه

    Browser/Mini App → Next.js on Vercel → Neon Postgres
                              ├─ Telegram Bot API
                              └─ selected AI provider
    Cloudflare Worker → check due sources → notify/queue only when work is due
    Optional R2 → temporary media/archive, only after setup
    Optional customer worker/VPS → heavy fetcher or self-hosted mode

Vercel/Neon را فعلاً حفظ کن و Cloudflare را فقط برای وظیفهٔ مشخص اضافه کن.

## قواعد

- Worker سبک باشد و فقط source due را بررسی کند، نه scan گران هر workspace.
- Neon free compute و scale-to-zero را در cadence لحاظ کن. در زمان بررسی Neon free سهمیه 100 CU-hours/project/month و idle scale-to-zero پنج‌دقیقه‌ای داشت. دوباره بررسی شود.
- Vercel Hobby در Terms برای استفادهٔ شخصی یا غیرتجاری تعریف شده است. عرضهٔ تجاری را روی پلن سازگار برنامه‌ریزی کن.
- Cloudflare KV سقف write روزانه دارد؛ برای queue از semantics و سهمیهٔ جاری Queues استفاده کن.
- Queue ممکن است پیام را بیش از یک بار تحویل دهد؛ consumer idempotent باشد.
- Cloudflare R2 در حساب بررسی‌شده فعال نبود. اجرای اصلی به bucket فرضی وابسته نشود.
- سقف مصرف per provider/workspace/project قابل مشاهده و هشدارپذیر باشد.
- provider جایگزین فقط از فهرست مجاز workspace اجرا شود؛ اتمام سهمیه باعث pause و notify شود.
- چند دیتابیس بی‌دلیل اضافه نکن. archive/export را از transactional source-of-truth جدا طراحی کن.

## مالکیت منابع

هر resource به platform, workspace یا customer_hosted تعلق داشته باشد. Secret reference جدا باشد. هر adapter health check و failure policy مشخص داشته باشد. انتقال دیتابیس با migration و بررسی صحت داده انجام شود، نه replication دوطرفهٔ مبهم.

## بررسی حساب

در ۱۴ دسامبر ۲۰۲۶ API بررسی‌شدهٔ Cloudflare برای R2 خطای 10042، فعال‌سازی R2 از داشبورد را گزارش کرد. پیش از توسعه وضعیت حساب و قیمت جاری دوباره خوانده شود.
