# مثال یکپارچه: Wowhead تا Telegram

این طرح است و به معنی اتصال واقعی سرویس‌ها نیست.

## گراف

    Wowhead RSS
      → Normalize
      → Deduplicate
      → Promotion/irrelevant? → yes: archive with reason
      → Extract article and media
      → Assign tags
          ├─ breaking → priority branch
          ├─ video → media branch
          ├─ product → store branch
          └─ ordinary → ordinary branch
      → Persian draft per destination
      → selected approver or explicitly enabled auto policy
      → Telegram destination

## نمونهٔ routing

| شرط | خروجی | مسئول | رسانه |
|---|---|---|---|
| game.wow + urgency.breaking | کانال اصلی فوری | approver منتخب | ادامه بدون ویدیو فقط با اجازه |
| media.video | کانال ویدیو | رسانه + approver | deadline قابل تنظیم |
| content.product | کانال فروشگاه | editor | قالب فروشگاه |
| سایر Warcraft | کانال اصلی | approver یا auto طبق تنظیم | رسانهٔ موجود |
| تبلیغ فاقد ارزش خبری | archive | — | — |

## pseudocode نمونه

    item = await source.read()
    normalized = normalize(item)
    if await dedup.seen(normalized):
        return archive("duplicate")
    extracted = await extractor.run(normalized)
    tagged = await rules.assignTags(extracted)
    routes = await rules.match(tagged)
    await Promise.all(routes.map(async route => {
      draft = await route.translator.run(tagged)
      media = route.waitForMedia
        ? await waitForMedia(route.mediaDeadline, route.mediaFallback)
        : tagged.media
      await route.reviewOrPublish({
        draft, media,
        idempotencyKey: tagged.id + ":" + route.destinationId
      })
    }))

این pseudocode API واقعی نیست. با NodeHandler، graph_run_steps و handoff فعلی تطبیق بده.

## failure cases

- feed نامعتبر: خطای source و backoff.
- parser شکست‌خورده: excerpt حفظ؛ Firecrawl فقط در صورت فعال بودن برای همان منبع.
- quota AI تمام: fallback مجاز یا waiting و notify.
- دانلودر دیرکرد: deadline اعمال و سایر موضوعات آزاد.
- ادمین بی‌پاسخ: طبق policy؛ پیش‌فرض بدون انتشار.
- Telegram 429: retry_after رعایت شود.
- پاسخ مبهم ارسال: delivery_unknown برای جلوگیری از duplicate.
- ویرایش بعد از تأیید: revision تازه و درخواست تأیید دوباره.

## پذیرش نمونه

با دادهٔ آزمایشی اثبات کن یک خبر به دو شاخه می‌رسد، متن/مقصد/مسئول جدا دارد، شکست یکی دیگری را متوقف نمی‌کند، retry duplicate نمی‌سازد و test mode پیام واقعی نمی‌فرستد.
