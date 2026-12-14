# n8n به‌عنوان الگوی تجربه

مراجع: https://github.com/n8n-io/n8n و https://docs.n8n.io/flow-logic/subworkflows/

## الگوهایی که برای News Desk مفیدند

- nodeهای قابل جست‌وجو و جابه‌جایی.
- پنل تنظیمات کناری.
- نمایش ورودی/خروجی و اجرای آزمایشی.
- sub-workflow با ورودی، خروجی و نسخهٔ مشخص.
- error path، retry، wait و execution history.

## مثال

    Parent: Wowhead News
      → Filter + tag
      → Execute sub-workflow: Persian translation v3
      → route destination branches

زیرگردش کار نسخهٔ منتشرشده را اجرا کند. parent و child run شناسه‌های جدا و ارتباط پایدار داشته باشند. انتشار نسخهٔ تازه رفتار اجرای قبلی را عوض نکند.

## مرز استفاده

موتور News Desk به queue خبر، snapshot، Telegram delivery و media jobs متصل است. n8n را فعلاً مرجع تجربه و subflow نگه دار، نه موتور تعبیه‌شدهٔ محصول. پیش از کپی یا embed کد، license نسخهٔ مشخص و شروط جاری را بررسی کن. open source بودن به تنهایی license تجاری دلخواه را تضمین نمی‌کند.
