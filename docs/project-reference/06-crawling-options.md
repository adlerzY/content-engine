# استخراج صفحه و Firecrawl

استخراج بومی با safeHttp پیش‌فرض است. Firecrawl فقط برای منبعی اضافه شود که parser معمولی در آن واقعاً جواب نداده است.

## نمونهٔ مسیر

    RSS → link → bounded native fetch → extract article/media
                                  ├─ success → normalize item
                                  └─ failure → optional Firecrawl
                                                 ├─ success → normalize
                                                 └─ failure → preserve excerpt + review

## تنظیم نمونه

    {
      "extractor": "native",
      "fallback": {
        "provider": "firecrawl",
        "enabled": false,
        "credentialRef": "secret://workspace/firecrawl",
        "maxPagesPerDay": 50,
        "maxResponseBytes": 2000000
      }
    }

این config مفهومی است و باید با API provider تطبیق یابد. Secret فقط سمت سرور resolve شود.

Firecrawl، https://github.com/firecrawl/firecrawl، ابزار استخراج وب است. آن را برای crawl گسترده یا هر خبر به‌طور پیش‌فرض اجرا نکن. فقط پس از خطای parser بومی، سقف صفحه و هزینهٔ workspace را بررسی کن.

401/403/429 و خطای تنظیمات retry فوری نشوند. اتمام سهمیه به waiting و اعلان منجر شود. اگر provider خاموش است، excerpt RSS حفظ و خبر برای بررسی علامت‌گذاری شود.
