# منابع خبر و RSS

[ورودی کانال تلگرام](14-telegram-access.md) از طریق وب‌هوک و صف زمان‌بند پیاده‌سازی شده است. این راهنما پیش‌نیازها و رفتار آلبوم و ویرایش را مشخص می‌کند.

## مثال منبع

    {
      "id": "wowhead-main",
      "kind": "rss",
      "name": "Wowhead",
      "url": "https://www.wowhead.com/news/rss",
      "pollIntervalMinutes": 15,
      "enabled": true,
      "options": {"language": "en", "extractArticle": true}
    }

## مدل خروجی نمونه

    {
      "source": {"id": "wowhead-main", "name": "Wowhead"},
      "externalId": "stable-guid-or-url",
      "canonicalUrl": "https://www.wowhead.com/news/example",
      "publishedAt": null,
      "title": "Example news",
      "body": "Readable article text",
      "media": [],
      "seenAt": "ISO timestamp"
    }

## ترتیب انتخاب اتصال

1. Feed رسمی RSS/Atom/JSON.
2. Webhook یا API رسمی و مجاز.
3. استخراج HTML محدود با safeHttp موجود.
4. RSSHub یا Firecrawl برای مشکل مشخص.
5. Telegram channel فقط با بات عضو و webhook مجاز، یا فوروارد دستی به بات ورودی.

RSSHub، https://github.com/DIYgod/RSSHub، feed generator است. مثال استفاده: برای سایتی که feed رسمی ندارد، مسیر مشخص RSSHub را به parser فعلی وصل کن. RSSHub reader یا publisher پروژه نیست. پیش از استفاده مسیر، پایداری، شرایط سرویس و هزینهٔ خودمیزبانی را بررسی کن.

Telegram Bot API برای بات عضو کانال channel_post و edited_channel_post می‌دهد. مثال: webhook → اعتبارسنجی secret_token → ذخیرهٔ update_id یکتا → normalize item. مرجع: https://core.telegram.org/bots/api#update

باتی که عضو کانال نیست نمی‌تواند محتوای دلخواه آن را بخواند. TDLib و حساب شخصی subsystem جداگانه با احراز هویت امن می‌خواهد. دسترسی عمومی به کانال‌ها را وعده نده و از آن برای دورزدن محدودیت Bot API استفاده نکن.

## شبکه و هزینه

- URL، DNS/IP خصوصی، redirect، scheme و پاسخ را بررسی کن. از safeHttp استفاده کن.
- timeout و سقف پاسخ داشته باش.
- یک source برای چند branch یک‌بار fetch شود.
- ETag/Last-Modified و cursor را در صورت پشتیبانی ذخیره کن.
- پاسخ خام retention محدود داشته باشد.
