import { getAdmin, listAdmins, upsertAdmin, deleteAdmin, hasPermission, type Role } from "@/lib/access";
import { config } from "@/lib/config";
import { verifyTelegramInitData } from "@/lib/telegram-webapp-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function fail(error: string, status = 400) {
  return Response.json({ ok: false, error }, { status, headers: noStore });
}

export async function GET(request: Request) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const admin = await getAdmin(userId);
  if (!admin || !hasPermission(admin.role, "admins.manage")) return fail("برای مدیریت Workspace دسترسی کافی نداری.", 403);
  const admins = await listAdmins();
  return Response.json({ ok: true, me: { id: admin.id, role: admin.role }, ownerId: config.telegramAdminId, admins }, { headers: noStore });
}

export async function POST(request: Request) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const admin = await getAdmin(userId);
  if (!admin || !hasPermission(admin.role, "admins.manage")) return fail("برای مدیریت Workspace دسترسی کافی نداری.", 403);
  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; }
  catch { return fail("درخواست JSON معتبر نیست."); }
  const targetId = Number(payload.telegramUserId);
  const role = typeof payload.role === "string" ? payload.role as Role : "viewer";
  const displayName = typeof payload.displayName === "string" ? payload.displayName.trim().slice(0, 80) : "";
  const enabled = typeof payload.enabled === "boolean" ? payload.enabled : true;
  const error = await upsertAdmin(admin, { userId: targetId, displayName, role, enabled });
  return error ? fail(error, 403) : Response.json({ ok: true }, { headers: noStore });
}

export async function DELETE(request: Request) {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return fail("Unauthorized", 401);
  const admin = await getAdmin(userId);
  if (!admin || !hasPermission(admin.role, "admins.manage")) return fail("برای مدیریت Workspace دسترسی کافی نداری.", 403);
  let payload: { telegramUserId?: unknown };
  try { payload = await request.json() as { telegramUserId?: unknown }; }
  catch { return fail("درخواست JSON معتبر نیست."); }
  const error = await deleteAdmin(admin, Number(payload.telegramUserId));
  return error ? fail(error, 403) : Response.json({ ok: true }, { headers: noStore });
}
