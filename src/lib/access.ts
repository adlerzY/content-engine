import { db } from "@/lib/db";
import { config } from "@/lib/config";
import { verifyTelegramInitData } from "@/lib/telegram-webapp-auth";

export const ROLES = ["owner", "administrator", "editor", "approver", "operator", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "queue.view",
  "queue.edit",
  "queue.publish",
  "sources.manage",
  "destinations.manage",
  "rules.manage",
  "prompts.manage",
  "models.manage",
  "media.manage",
  "admins.manage",
  "system.manage"
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type Admin = { id: number; name: string; role: Role };

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  administrator: PERMISSIONS,
  editor: ["queue.view", "queue.edit", "media.manage"],
  approver: ["queue.view", "queue.edit", "queue.publish"],
  operator: ["queue.view", "sources.manage", "destinations.manage", "rules.manage", "media.manage"],
  viewer: ["queue.view"]
};

const ROLE_RANK: Record<Role, number> = {
  owner: 100,
  administrator: 80,
  approver: 30,
  editor: 20,
  operator: 20,
  viewer: 10
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function permissionsFor(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canManageRole(actor: Role, target: Role): boolean {
  return actor === "owner" || ROLE_RANK[actor] > ROLE_RANK[target];
}

export async function getAdmin(userId: number): Promise<Admin | null> {
  if (userId === config.telegramAdminId) return { id: userId, name: "Owner", role: "owner" };
  const rows = await db()`
    SELECT telegram_user_id, display_name, role
    FROM admin_users
    WHERE telegram_user_id = ${userId} AND enabled = TRUE
    LIMIT 1
  ` as unknown as Array<{ telegram_user_id: number | string; display_name: string; role: string }>;
  const row = rows[0];
  if (!row || !isRole(row.role)) return null;
  return { id: Number(row.telegram_user_id), name: row.display_name || String(row.telegram_user_id), role: row.role };
}

export async function authorizeAdmin(request: Request, permission: Permission): Promise<Admin | null> {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return null;

  const rawProjectId = request.headers.get("x-project-id")?.trim() || "content-engine";
  const projectId = /^[a-z0-9][a-z0-9-]{2,79}$/i.test(rawProjectId) ? rawProjectId : "content-engine";
  const admin = await getAdmin(userId);

  // Workspace owners/admins can operate in every non-archived project.
  if (admin && (admin.role === "owner" || admin.role === "administrator")) {
    const projectRows = await db()`
      SELECT 1 FROM workspace_projects WHERE id = ${projectId} AND status <> 'archived' LIMIT 1
    `;
    return projectRows.length > 0 && hasPermission(admin.role, permission) ? admin : null;
  }

  const rows = await db()`
    SELECT m.telegram_user_id, m.display_name, m.role
    FROM project_members m
    INNER JOIN workspace_projects p ON p.id = m.project_id AND p.status <> 'archived'
    WHERE m.project_id = ${projectId}
      AND m.telegram_user_id = ${userId}
      AND m.enabled = TRUE
    LIMIT 1
  ` as unknown as Array<{ telegram_user_id: number | string; display_name: string; role: string }>;
  const member = rows[0];
  if (!member || !isRole(member.role)) return null;
  const projectAdmin: Admin = {
    id: Number(member.telegram_user_id),
    name: member.display_name || String(member.telegram_user_id),
    role: member.role
  };
  return hasPermission(projectAdmin.role, permission) ? projectAdmin : null;
}

export async function logActivity(
  actorId: number | null,
  action: string,
  target = "",
  detail = "",
  projectId = "content-engine"
): Promise<void> {
  try {
    await db()`
      INSERT INTO activity_log (project_id, actor_id, action, target, detail)
      VALUES (${projectId}, ${actorId}, ${action}, ${target.slice(0, 200)}, ${detail.slice(0, 500)})
    `;
  } catch (error) {
    console.error("Activity log failed:", error instanceof Error ? error.message : error);
  }
}

export async function listAdmins() {
  return db()`
    SELECT telegram_user_id::text AS telegram_user_id, display_name, role, enabled, added_by::text AS added_by, created_at
    FROM admin_users
    ORDER BY created_at ASC
  ` as unknown as Promise<Array<{
    telegram_user_id: string;
    display_name: string;
    role: Role;
    enabled: boolean;
    added_by: string | null;
    created_at: string;
  }>>;
}

export async function upsertAdmin(
  actor: Admin,
  input: { userId: number; displayName: string; role: Role; enabled: boolean }
): Promise<string | null> {
  if (!hasPermission(actor.role, "admins.manage")) return "دسترسی کافی برای مدیریت مدیران ندارید.";
  if (!Number.isSafeInteger(input.userId) || input.userId <= 0) return "شناسه عددی تلگرام معتبر نیست.";
  if (!isRole(input.role)) return "نقش انتخاب‌شده معتبر نیست.";
  if (input.userId === config.telegramAdminId) return "مالک اصلی از طریق متغیر محیطی تعیین می‌شود و قابل تغییر نیست.";
  if (input.userId === actor.id) return "تغییر نقش یا وضعیت حساب خودت مجاز نیست.";
  if (!canManageRole(actor.role, input.role)) return "نمی‌توانی نقشی هم‌سطح یا بالاتر از نقش خودت اعطا کنی.";

  const existing = await db()`
    SELECT role FROM admin_users WHERE telegram_user_id = ${input.userId} LIMIT 1
  ` as unknown as Array<{ role: string }>;
  if (existing[0] && isRole(existing[0].role) && !canManageRole(actor.role, existing[0].role)) {
    return "این مدیر هم‌سطح یا بالاتر از توست و قابل ویرایش نیست.";
  }

  await db()`
    INSERT INTO admin_users (telegram_user_id, display_name, role, enabled, added_by, updated_at)
    VALUES (${input.userId}, ${input.displayName.slice(0, 80)}, ${input.role}, ${input.enabled}, ${actor.id}, NOW())
    ON CONFLICT (telegram_user_id) DO UPDATE
      SET display_name = EXCLUDED.display_name, role = EXCLUDED.role,
          enabled = EXCLUDED.enabled, updated_at = NOW()
  `;
  await logActivity(actor.id, "admin.save", String(input.userId), `${input.role}${input.enabled ? "" : " (disabled)"}`);
  return null;
}

export async function deleteAdmin(actor: Admin, userId: number): Promise<string | null> {
  if (!hasPermission(actor.role, "admins.manage")) return "دسترسی کافی برای مدیریت مدیران ندارید.";
  if (!Number.isSafeInteger(userId) || userId <= 0) return "شناسه عددی تلگرام معتبر نیست.";
  if (userId === config.telegramAdminId) return "مالک اصلی قابل حذف نیست.";
  if (userId === actor.id) return "حذف حساب خودت مجاز نیست.";

  const existing = await db()`
    SELECT role FROM admin_users WHERE telegram_user_id = ${userId} LIMIT 1
  ` as unknown as Array<{ role: string }>;
  if (!existing[0]) return "این مدیر پیدا نشد.";
  if (isRole(existing[0].role) && !canManageRole(actor.role, existing[0].role)) {
    return "این مدیر هم‌سطح یا بالاتر از توست و قابل حذف نیست.";
  }
  await db()`DELETE FROM admin_users WHERE telegram_user_id = ${userId}`;
  await logActivity(actor.id, "admin.delete", String(userId));
  return null;
}