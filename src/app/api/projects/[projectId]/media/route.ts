import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { authorizeProject } from "@/lib/workspaces";
import { hasPermission, logActivity } from "@/lib/access";
import { deleteR2Object, getR2Config, uploadR2Object } from "@/lib/media-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const NO_STORE = { "Cache-Control": "no-store" };
const MAX_ASSET_COUNT = 200;
function fail(error: string, status = 400) { return Response.json({ ok: false, error }, { status, headers: NO_STORE }); }
function safeFileName(value: string): string {
  const clean = value.normalize("NFKC").replace(/[\/\\]/g, "-").replace(/[^\p{L}\p{N}._ -]/gu, "").trim().slice(0, 120);
  return clean || "image";
}

function detectImage(buffer: Buffer): { mime: string; extension: string } | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: "image/jpeg", extension: "jpg" };
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: "image/png", extension: "png" };
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return { mime: "image/webp", extension: "webp" };
  if (buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.toString("ascii", 0, 6))) return { mime: "image/gif", extension: "gif" };
  return null;
}
function positiveEnv(name: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= min ? Math.min(Math.floor(value), max) : fallback;
}
async function acquireMediaLock(projectId: string): Promise<boolean> {
  const rows = await db()`
    INSERT INTO job_locks (name, locked_until)
    VALUES (${`media-upload:${projectId}`}, NOW() + INTERVAL '90 seconds')
    ON CONFLICT (name) DO UPDATE SET locked_until = EXCLUDED.locked_until
    WHERE job_locks.locked_until < NOW()
    RETURNING name
  `;
  return rows.length > 0;
}
async function releaseMediaLock(projectId: string): Promise<void> {
  try { await db()`UPDATE job_locks SET locked_until = NOW() WHERE name = ${`media-upload:${projectId}`}`; }
  catch (error) { console.error("Media upload lock release failed:", error instanceof Error ? error.message : error); }
}

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  if (!(await authorizeProject(request, "queue.view", projectId))) return fail("Unauthorized", 401);
  try {
    const sql = db();
    const [items, usage] = await Promise.all([
      sql`SELECT id, file_name, mime_type, size_bytes::text AS size_bytes, public_url, alt_text, uploaded_by::text AS uploaded_by, created_at
          FROM media_assets WHERE project_id = ${projectId} ORDER BY created_at DESC LIMIT ${MAX_ASSET_COUNT}`,
      sql`SELECT COUNT(*)::int AS count, COALESCE(SUM(size_bytes), 0)::text AS bytes FROM media_assets WHERE project_id = ${projectId}`
    ]);
    const access = await authorizeProject(request, "queue.view", projectId);
    return Response.json({ ok: true, items, usage: usage[0] || { count: 0, bytes: "0" }, canManage: Boolean(access && hasPermission(access.role, "media.manage")), limits: {
      maxFileBytes: positiveEnv("MEDIA_MAX_UPLOAD_BYTES", 4 * 1024 * 1024, 64 * 1024, 20 * 1024 * 1024),
      maxProjectBytes: positiveEnv("MEDIA_MAX_PROJECT_BYTES", 500 * 1024 * 1024, 1024 * 1024, 5 * 1024 * 1024 * 1024),
      maxFiles: MAX_ASSET_COUNT
    }, configured: Boolean(getR2Config()) }, { headers: NO_STORE });
  } catch (error) {
    console.error("Project media listing failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری کتابخانه رسانه انجام نشد.", 500);
  }
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const access = await authorizeProject(request, "media.manage", projectId);
  if (!access) return fail("برای مدیریت فایل‌های این پروژه دسترسی نداری.", 403);
  const config = getR2Config();
  if (!config) return fail("اتصال Cloudflare R2 تنظیم نشده است. متغیرهای R2 را در محیط سرور تعریف کن.", 503);

  const maxFileBytes = positiveEnv("MEDIA_MAX_UPLOAD_BYTES", 4 * 1024 * 1024, 64 * 1024, 20 * 1024 * 1024);
  const declaredLength = Number(request.headers.get("content-length") || 0);
  // Multipart framing adds a small amount beyond the raw file bytes.
  if (declaredLength > maxFileBytes + 128 * 1024) return fail(`حجم فایل باید حداکثر ${Math.round(maxFileBytes / 1024 / 1024)} مگابایت باشد.`, 413);
  let form: FormData;
  try { form = await request.formData(); } catch { return fail("فرم بارگذاری معتبر نیست."); }
  const file = form.get("file");
  const altText = typeof form.get("altText") === "string" ? String(form.get("altText")).trim().slice(0, 300) : "";
  if (!(file instanceof File)) return fail("فایلی برای بارگذاری انتخاب نشده است.");
  const maxProjectBytes = positiveEnv("MEDIA_MAX_PROJECT_BYTES", 500 * 1024 * 1024, 1024 * 1024, 5 * 1024 * 1024 * 1024);
  if (file.size <= 0 || file.size > maxFileBytes) return fail(`حجم فایل باید حداکثر ${Math.round(maxFileBytes / 1024 / 1024)} مگابایت باشد.`, 413);

  const sql = db();
  if (!(await acquireMediaLock(projectId))) return fail("یک بارگذاری دیگر در این پروژه در حال انجام است. کمی بعد دوباره تلاش کن.", 409);
  try {
    const counts = await sql`SELECT COUNT(*)::int AS count, COALESCE(SUM(size_bytes), 0)::text AS bytes FROM media_assets WHERE project_id = ${projectId}` as unknown as Array<{ count: number; bytes: string }>;
    if (Number(counts[0]?.count || 0) >= MAX_ASSET_COUNT) return fail("سقف تعداد فایل‌های این پروژه تکمیل شده است.", 409);
    if (Number(counts[0]?.bytes || 0) + file.size > maxProjectBytes) return fail("سقف فضای رسانه‌ای این پروژه تکمیل شده است.", 409);

    const buffer = Buffer.from(await file.arrayBuffer());
    const image = detectImage(buffer);
    if (!image) return fail("فقط تصاویر JPG، PNG، WebP و GIF مجاز هستند.");
    const id = randomUUID();
    const now = new Date();
    const storageKey = `projects/${projectId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${id}.${image.extension}`;
    const publicUrl = await uploadR2Object(config, storageKey, buffer, image.mime);
    try {
      const rows = await sql`
        INSERT INTO media_assets (id, project_id, storage_key, file_name, mime_type, size_bytes, public_url, alt_text, uploaded_by)
        VALUES (${id}, ${projectId}, ${storageKey}, ${safeFileName(file.name)}, ${image.mime}, ${file.size}, ${publicUrl}, ${altText}, ${access.id})
        RETURNING id, file_name, mime_type, size_bytes::text AS size_bytes, public_url, alt_text, uploaded_by::text AS uploaded_by, created_at
      `;
      await logActivity(access.id, "media.upload", id, safeFileName(file.name), projectId);
      return Response.json({ ok: true, item: rows[0] }, { headers: NO_STORE });
    } catch (error) {
      try { await deleteR2Object(config, storageKey); } catch { /* preserve the database failure */ }
      throw error;
    }
  } catch (error) {
    console.error("Project media upload failed:", error instanceof Error ? error.message : error);
    return fail("بارگذاری فایل انجام نشد. تنظیمات R2 و دسترسی Bucket را بررسی کن.", 502);
  } finally {
    await releaseMediaLock(projectId);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const access = await authorizeProject(request, "media.manage", projectId);
  if (!access) return fail("برای مدیریت فایل‌های این پروژه دسترسی نداری.", 403);
  let payload: { id?: unknown };
  try { payload = await request.json() as typeof payload; } catch { return fail("درخواست JSON معتبر نیست."); }
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  if (!id || id.length > 80) return fail("شناسه فایل معتبر نیست.");
  const config = getR2Config();
  if (!config) return fail("اتصال Cloudflare R2 تنظیم نشده است.", 503);
  const sql = db();
  try {
    const rows = await sql`SELECT storage_key FROM media_assets WHERE id = ${id} AND project_id = ${projectId} LIMIT 1` as unknown as Array<{ storage_key: string }>;
    if (!rows[0]) return fail("فایل پیدا نشد.", 404);
    await deleteR2Object(config, rows[0].storage_key);
    await sql`DELETE FROM media_assets WHERE id = ${id} AND project_id = ${projectId}`;
    await logActivity(access.id, "media.delete", id, rows[0].storage_key, projectId);
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("Project media delete failed:", error instanceof Error ? error.message : error);
    return fail("حذف فایل انجام نشد.", 502);
  }
}
