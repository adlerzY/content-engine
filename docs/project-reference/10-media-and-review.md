# رسانه، بازبینی و صف موضوعی

## مثال خبر فوری ویدیودار

    دریافت خبر
      → tags: game.wow, urgency.breaking, media.video
      → ساخت draft مستقل برای مقصد اصلی
      → درخواست رسانه از downloader
      → اطلاع به approver منتخب
      → انتظار تا مهلت رسانه
           ├─ فایل رسید → ادامه
           └─ timeout → لینک متنی فقط اگر policy اجازه دهد
      → انتشار فقط با رعایت مجوز و تأیید

مهلت رسانه، مدت قفل صف و مهلت تصمیم ادمین سه تنظیم مستقل هستند. ۳۰ دقیقه مثال اولیه است، نه مقدار قطعی. هرکدام قابل تنظیم و خاموش باشد.

## صف موضوعی

کلید صف قابل تعریف با template است، مانند destination_id + game_tag. خبرهای موضوع دیگر آزاد می‌مانند. برچسب urgency.break_queue می‌تواند از صف همان موضوع عبور کند.

## تصمیم انسانی

نمونه: به دو approver اطلاع بده و اولین تصمیم معتبر برای همان revision را اعمال کن. ویرایش متن، revision را تغییر دهد و تأیید قبلی را باطل کند. رد صریح هرگز به انتشار خودکار تبدیل نشود.

## Telegram و media

- file_id متعلق به همان bot است؛ cache بر اساس bot id و source hash باشد.
- پاسخ downloader با request/run id و message id جفت شود.
- ارتباط خصوصی bot-to-bot نیازمند تنظیم رسمی دو سمت است. برای هر downloader probe واقعی بساز.
- محدودیت جاری Bot API برای URL و upload بررسی شود.
- retry_after هنگام 429 رعایت شود؛ بات دیگر برای دورزدن محدودیت استفاده نشود.
- پاسخ مبهم ارسال به delivery_unknown برود تا duplicate ارسال نشود.

## status نمونه

    queued → sent_to_downloader → waiting_media → media_ready
      → awaiting_approval → scheduled → sent

media_timeout، approval_expired، delivery_retry و quota_wait جدا ثبت شوند.
