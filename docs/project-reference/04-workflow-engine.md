# موتور گردش کار و شاخه‌ها

## مدل نمونه

    Trigger → Normalize → Filter → Tagger
                              ├─ urgent → Translator → Review → Main channel
                              ├─ video → Media wait → Video channel
                              └─ product → Formatter → Store channel

هر زیرشاخه status، attempts، result، error و next-attempt time مستقل دارد. Merge باید تا تکمیل همهٔ والدهای فعال منتظر بماند. شکست یک شاخه، بقیه را fail نمی‌کند مگر join صریحاً به آن وابسته باشد.

## قرارداد اجرا

- هر اجرای زنده به snapshot منتشرشده متصل باشد.
- ویرایش پیش‌نویس به اجرای درحال کار سرایت نکند.
- retry خارجی idempotency key داشته باشد.
- pending/running/waiting/success/failed/skipped/cancelled تفکیک شوند.
- secret در log، event، API یا خطا ظاهر نشود.
- نتیجهٔ هر شاخه و مقصد جدا ثبت شود.
- اجرای تست به API انتشار یا write خارجی دست نزند.
- subflow ورودی/خروجی مشخص، نسخهٔ منتشرشده و parent/child run relation داشته باشد.

## مثال subflow

    Parent: Wowhead News
      → Filter + tag
      → Persian translation v3 (input: article, output: faDraft)
      → destination branches

ارتقای نسخهٔ ترجمه رفتار اجرای قبلی را عوض نکند. والد دوباره publish شود تا نسخهٔ جدید را بگیرد.

## رابط

React Flow را برای editor بررسی کن. بوم در صورت باز شدن lazy-load شود و فرزندان nodeهای بزرگ قابل collapse باشند. راهنمای performance: https://reactflow.dev/learn/advanced-use/performance

## بررسی

موتور فعلی: https://github.com/adlerzY/content-engine/blob/main/src/lib/workflow/executor.ts

موتور قالب: https://github.com/vercel-labs/workflow-builder-template/blob/main/lib/workflow-executor.workflow.ts

قبل از تعویض موتور، merge/join، retry و recovery را با نمونهٔ واقعی مقایسه کن.
