# خبر، برچسب و هوش مصنوعی

## مدل مفهومی خبر

    NewsItem {
      id, source, externalId, canonicalUrl, publishedAt,
      title, body, excerpt,
      media: [{kind, url, provenance}],
      tags: [{key, confidence, assignedBy}],
      priority, language, extractionWarnings
    }

این مدل نمونه است. پیش از schema change با مدل فعلی تطبیق و migration سازگار تهیه کن.

## قانون نمونه

    name: urgent-warcraft-video
    when all:
      tag game.wow
      tag urgency.breaking
      tag media.video
    then:
      set priority 100
      route branch.wow-breaking-video
      notify selected approver

قواعد ثابت پیش از AI اجرا شوند. خروجی نامطمئن مدل برچسب پیشنهادی باشد و تصمیم حساس را خودکار نهایی نکند.

## عامل‌ها

| عامل | کار |
|---|---|
| Extractor | متن، تصویر و لینک از صفحه |
| Classifier/Jev | برچسب، امتیاز و دلیل |
| Translator | ترجمهٔ شاخه |
| Editor | قالب مقصد |
| Validator | کنترل policy پیش از انتشار |

هر نقش profile و provider policy مستقل داشته باشد. مثال: primary Gemini، fallback Workers AI، هنگام اتمام هر دو waiting و notify. هیچ fallback پولی بدون opt-in مجاز نیست.

usage، latency، provider، model، قیمت برآوردی و نتیجه را ثبت کن. دادهٔ Telegram را به مدل نفرست مگر مجوز استفاده از محتوا روشن باشد.
