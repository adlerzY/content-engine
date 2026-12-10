# Personal Content Engine

یک ابزار شخصی برای دریافت خبر از Wowhead، ساخت پیش‌نویس فارسی، تأیید در تلگرام و انتشار در کانال. این نسخه فقط برای یک مدیر طراحی شده است.

## معماری فعلی

- Next.js App Router روی Vercel
- GitHub Actions برای اجرای دوره‌ای هر ۱۰ دقیقه
- Neon PostgreSQL برای ذخیره دائمی
- Telegram Bot API برای دریافت تأیید و انتشار
- Gemini API برای ترجمه و خلاصه‌سازی (اختیاری)
- RSS Wowhead به‌عنوان تنها منبع نسخه اول

Vercel Hobby Cron در حال حاضر فقط روزی یک‌بار اجرا می‌شود؛ به همین دلیل زمان‌بندی ۱۰ دقیقه‌ای از GitHub Actions انجام می‌شود و آن فقط endpoint امن Vercel را فراخوانی می‌کند.

## پیش‌نیازها

- Node.js 20.9 یا بالاتر (Node 26 نیز مناسب است)
- حساب GitHub
- حساب Vercel
- دیتابیس Neon PostgreSQL
- ربات ساخته‌شده با @BotFather
- کلید Gemini API در صورت نیاز به ترجمه خودکار

## راه‌اندازی محلی

```bash
npm install
cp .env.example .env.local
```

مقادیر `.env.local` را تکمیل کن، سپس فایل `db/schema.sql` را یک‌بار در SQL Editor دیتابیس Neon اجرا کن.

```bash
npm run dev
```

## متغیرهای محیطی

- `APP_BASE_URL`: آدرس دامنه Production پروژه Vercel
- `DATABASE_URL`: رشته اتصال Neon PostgreSQL
- `TELEGRAM_BOT_TOKEN`: توکن ربات
- `TELEGRAM_ADMIN_ID`: شناسه عددی حساب تلگرام مدیر
- `TELEGRAM_ADMIN_CHAT_ID`: شناسه چت خصوصی مدیر با ربات؛ معمولاً همان شناسه عددی مدیر
- `TELEGRAM_CHANNEL_ID`: آیدی کانال مثل `@my_channel` یا شناسه عددی
- `TELEGRAM_WEBHOOK_SECRET`: راز اختصاصی webhook تلگرام با کاراکترهای مجاز
- `CRON_SECRET`: راز تصادفی برای محافظت از endpoint دریافت خبر
- `GEMINI_API_KEY`: کلید Gemini؛ بدون آن پیش‌نویس با متن اصلی RSS ساخته می‌شود
- `GEMINI_MODEL`: مدل Gemini، پیش‌فرض `gemini-3.8-flash`
- `WOWHEAD_RSS_URL`: فید منبع، پیش‌فرض `https://www.wowhead.com/news/rss/all`

از یک مقدار تصادفی طولانی برای `CRON_SECRET` و `TELEGRAM_WEBHOOK_SECRET` استفاده کن. توکن‌ها را در GitHub یا فایل‌های قابل انتشار قرار نده.

## راه‌اندازی Telegram

1. با @BotFather ربات را بساز.
2. ربات را در چت خصوصی باز کن و `/start` بفرست.
3. شناسه عددی خودت را در `TELEGRAM_ADMIN_ID` و `TELEGRAM_ADMIN_CHAT_ID` قرار بده.
4. ربات را در کانال مقصد Admin کن و مجوز ارسال پیام بده.
5. پس از Deploy، مقادیر `APP_BASE_URL`, `TELEGRAM_BOT_TOKEN` و `TELEGRAM_WEBHOOK_SECRET` را در محیط محلی قرار بده و اجرا کن:

```bash
npm run telegram:set-webhook
```

## راه‌اندازی Neon

1. یک پروژه PostgreSQL در Neon بساز.
2. رشته اتصال را به‌عنوان `DATABASE_URL` در Vercel و `.env.local` قرار بده.
3. محتوای `db/schema.sql` را در Neon SQL Editor اجرا کن.

## راه‌اندازی Vercel

1. مخزن GitHub را به Vercel متصل کن.
2. Framework را Next.js بگذار.
3. تمام متغیرهای `.env.example` را در Project Settings → Environment Variables ثبت کن.
4. Deploy بگیر.
5. مطمئن شو `APP_BASE_URL` در محیط محلی به دامنه Production اشاره می‌کند و webhook تلگرام را ثبت کن.

## راه‌اندازی GitHub Actions

در مخزن GitHub از Settings → Secrets and variables → Actions دو Secret بساز:

- `APP_BASE_URL`: آدرس دامنه Production بدون اسلش انتهایی
- `CRON_SECRET`: دقیقاً همان مقدار `CRON_SECRET` در Vercel

Workflow در `.github/workflows/fetch-wowhead.yml` هر ۱۰ دقیقه endpoint را فراخوانی می‌کند. اجرای زمان‌بندی‌شده GitHub Actions ممکن است در زمان‌های پرترافیک با تأخیر انجام شود. برای تست دستی از Actions → Fetch Wowhead News → Run workflow استفاده کن.

## روند کار

1. GitHub Actions، `POST /api/cron/fetch` را فراخوانی می‌کند.
2. API با `CRON_SECRET` احراز هویت می‌کند.
3. فید Wowhead دریافت و آیتم‌های جدید در دیتابیس ذخیره می‌شوند.
4. حداکثر دو خبر در هر اجرا برای ساخت پیش‌نویس پردازش می‌شوند.
5. پیش‌نویس برای مدیر در تلگرام ارسال می‌شود.
6. با دکمه تأیید، خبر در کانال منتشر می‌شود؛ با رد، از صف انتشار خارج می‌شود.
7. برای ویرایش، روی پیام پیش‌نمایش Reply کن و متن جایگزین را بفرست؛ سپس تأیید کن.

## نکات مهم نسخه اول

- هیچ خبر یا محتوایی بدون تأیید مدیر منتشر نمی‌شود.
- در صورت تنظیم نبودن Gemini، متن RSS به‌صورت اصلی برای ویرایش دستی ارسال می‌شود.
- شناسه خبر از GUID فید ساخته می‌شود تا تکراری‌ها دوباره وارد صف نشوند. آخرین GUID دیده‌شده هم ذخیره می‌شود تا اجرای اول فقط جدیدترین خبر را وارد کند و آرشیو قدیمی Wowhead را یک‌باره به تلگرام نفرستد.
- وضعیت `publishing` برای جلوگیری از انتشار دوباره هم‌زمان استفاده می‌شود. در صورت قطع ارتباط بعد از ارسال موفق تلگرام و قبل از ثبت دیتابیس، وضعیت ممکن است برای بررسی دستی باقی بماند؛ به همین دلیل تاریخچه و وضعیت انتشار را قبل از راه‌اندازی واقعی تست کن.
- فعلاً فقط RSS استفاده می‌شود؛ استخراج HTML فقط در صورت نیاز و پس از بررسی شرایط دسترسی منبع اضافه خواهد شد.
