"use client";

export function SourceFields({ telegram, locked = false, onKind, url, onUrl, interval, onInterval }: {
  telegram: boolean;
  locked?: boolean;
  onKind: (telegram: boolean) => void;
  url: string;
  onUrl: (url: string) => void;
  interval: string;
  onInterval: (minutes: string) => void;
}) {
  return (
    <>
      {!locked && (
        <div className="ce-field">
          <span className="ce-label">نوع منبع</span>
          <div className="ce-seg" role="group" aria-label="نوع منبع">
            <button type="button" aria-pressed={!telegram} onClick={() => { if (telegram) { onKind(false); onUrl(""); } }}>RSS / Atom</button>
            <button type="button" aria-pressed={telegram} onClick={() => { if (!telegram) { onKind(true); onUrl(""); } }}>کانال تلگرام</button>
          </div>
        </div>
      )}
      <label className="ce-field">
        <span className="ce-label">{telegram ? "کانال تلگرام" : "آدرس RSS / Atom"}</span>
        <input className="ce-input" dir="ltr" type={telegram ? "text" : "url"} value={url}
          onChange={(e) => onUrl(e.target.value)} readOnly={locked && telegram} maxLength={telegram ? 100 : 2000}
          required placeholder={telegram ? "@channel  /  -1001234567890" : "https://example.com/feed.xml"} />
      </label>
      {telegram ? (
        <p className="ce-help">{locked
          ? "کانال با شناسهٔ ثابت ذخیره شده است. برای تغییر کانال، منبع تازه بساز."
          : "خودت و بات میز خبر باید در کانال دسترسی مدیریت داشته باشید. پس از فعال‌سازی پروژه و انتشار کانکشن، پست‌های جدید با وب‌هوک می‌رسند. از کانال مقصد یا بازبینی استفاده نکن."}</p>
      ) : (
        <label className="ce-field">
          <span className="ce-label">فاصلهٔ بررسی <small>دقیقه</small></span>
          <input className="ce-input" type="number" min={1} max={10080} value={interval} onChange={(e) => onInterval(e.target.value)} required />
        </label>
      )}
    </>
  );
}
