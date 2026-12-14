import { db } from "@/lib/db";
import { getAdmin, hasPermission, type Permission, type Role } from "@/lib/access";
import { requestUserId } from "@/lib/browser-session";

export const DEFAULT_PROJECT_ID = "content-engine";

export type ProjectAccess = {
  id: number;
  projectId: string;
  role: Role;
  displayName: string;
  workspaceRole: Role | null;
};

const accessInflight = new Map<string, Promise<ProjectAccess | null>>();

export function projectIdFromRequest(request: Request): string {
  const value = request.headers.get("x-project-id")?.trim();
  return value && /^[a-z0-9][a-z0-9-]{2,79}$/i.test(value) ? value : DEFAULT_PROJECT_ID;
}

export function invalidateAccessCache(): void {
  accessInflight.clear();
}

async function loadProjectAccess(userId: number, projectId: string): Promise<ProjectAccess | null> {
  const [projectRows, workspaceAdmin, memberRows] = await Promise.all([
    db()`
      SELECT id, created_by, status
      FROM workspace_projects
      WHERE id = ${projectId}
      LIMIT 1
    ` as unknown as Promise<Array<{ id: string; created_by: number | string | null; status: string }>>,
    getAdmin(userId),
    db()`
      SELECT display_name, role
      FROM project_members
      WHERE project_id = ${projectId}
        AND telegram_user_id = ${userId}
        AND enabled = TRUE
      LIMIT 1
    ` as unknown as Promise<Array<{ display_name: string; role: string }>>
  ]);

  const project = projectRows[0];
  if (!project || project.status === "archived") return null;
  const member = memberRows[0];

  if (member?.role === "owner") {
    return { id: userId, projectId, role: "owner", displayName: member.display_name || String(userId), workspaceRole: workspaceAdmin?.role || null };
  }

  if (workspaceAdmin?.role === "owner" || workspaceAdmin?.role === "administrator") {
    return { id: userId, projectId, role: workspaceAdmin.role, displayName: workspaceAdmin.name, workspaceRole: workspaceAdmin.role };
  }

  if (member && ["administrator", "editor", "approver", "operator", "viewer"].includes(member.role)) {
    return {
      id: userId,
      projectId,
      role: member.role as Role,
      displayName: member.display_name || String(userId),
      workspaceRole: workspaceAdmin?.role || null
    };
  }

  return null;
}

export async function resolveProjectAccess(userId: number, projectId: string): Promise<ProjectAccess | null> {
  const key = `${userId}:${projectId}`;
  const running = accessInflight.get(key);
  if (running) return running;
  const job = loadProjectAccess(userId, projectId).finally(() => {
    if (accessInflight.get(key) === job) accessInflight.delete(key);
  });
  accessInflight.set(key, job);
  return job;
}

export async function authorizeProject(
  request: Request,
  permission: Permission,
  projectId = projectIdFromRequest(request)
): Promise<ProjectAccess | null> {
  const userId = await requestUserId(request);
  if (!userId) return null;
  const access = await resolveProjectAccess(userId, projectId);
  return access && permission !== "admins.manage" && hasPermission(access.role, permission) ? access : null;
}

export async function isWorkspaceManager(userId: number): Promise<boolean> {
  const admin = await getAdmin(userId);
  return admin?.role === "owner" || admin?.role === "administrator";
}

export async function canManageProjectMembers(userId: number, projectId: string): Promise<boolean> {
  const access = await resolveProjectAccess(userId, projectId);
  return Boolean(access && (access.role === "owner" || access.role === "administrator"));
}
