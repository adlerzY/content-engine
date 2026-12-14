# هویت و فضای کاری

[وضعیت فعلی ورود](14-telegram-access.md) شامل Telegram OIDC در مرورگر و اعتبارسنجی دادهٔ امضاشدهٔ مینی‌اپ است. حساب گوگل، گذرواژه و مدل چندمشتری زیر در حد طرح‌اند.

## ورود

- Mini App: اعتبارسنجی initData در سرور و ایجاد News Desk session.
- Web: Telegram OIDC با state، nonce، PKCE و بررسی امضای ID token.
- Google: provider اختیاری و قابل خاموشی، محدود به allowlist. حساب با claim پایدار sub پیوند بخورد، نه email به‌تنهایی.
- Password: کاربر موجود پس از احراز هویت Telegram آن را فعال کند. Password hashing امن، TOTP، کد بازیابی یک‌بارمصرف و revoke session.

پروتکل و کتابخانهٔ جاری را پیش از انتخاب بررسی کن. نشست Secure/HttpOnly/SameSite، CSRF protection و rate limiting داشته باشد.

## مدل نمونه

    account
      └─ workspace (tenant and resource boundary)
           ├─ workspace_member(role, expires_at, status)
           ├─ invitation(token_hash, expires_at, max_uses, role)
           ├─ projects
           ├─ resource_connections(encrypted_secret_ref, owner)
           └─ quotas and usage ledger

تمام queryهای کاربر با workspace_id محدود شوند. Permission در هر request بررسی شود. Cache دسترسی tenant-aware و کوتاه‌عمر باشد. تست دسترسی متقاطع بین دو workspace لازم است.

## نمونهٔ نقش

owner, administrator, editor, approver, operator, viewer به permissionهای محدودتر نگاشت شوند. مسئول تأیید کانکشن یا شاخه از اعضای workspace انتخاب شود.

## دعوت و پشتیبانی

- دعوت دائمی یا دارای تاریخ پایان، ابطال‌پذیر و دارای تعداد مصرف محدود باشد.
- هفت روز قبل از انقضا اعلان ارسال شود.
- انقضای عضو دسترسی او را قطع کند.
- انقضای workspace ingestion و publish را طبق قرارداد متوقف کند.
- میزبان سرویس فقط سلامت، مصرف و عضویت را ببیند. مشاهدهٔ محتوای مشتری نیازمند درخواست، تأیید، مهلت و audit log باشد.
- دموی عمومی فقط دادهٔ ساختگی و عملیات غیرفعال داشته باشد.
