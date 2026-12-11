import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const payloadRoot = resolve(scriptDir, "../payload");
const projectRoot = process.cwd();
const files = new Map();
const moves = [
  ["src/app/api/desk/control/page.tsx", "src/app/desk/control/page.tsx"],
  ["src/app/api/desk/control/control-client.tsx", "src/app/desk/control/control-client.tsx"],
  ["src/app/desk/control/route.ts", "src/app/api/desk/control/route.ts"]
];

async function exists(path) {
  try { await stat(path); return true; } catch { return false; }
}

async function readText(path) {
  return (await readFile(path, "utf8")).replace(/\r\n?/g, "\n");
}

async function collect(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) await collect(absolute);
    else if (entry.isFile()) {
      const target = relative(payloadRoot, absolute).split(sep).join("/");
      const content = await readFile(absolute);
      if (/\.(?:[cm]?[jt]sx?)$/i.test(entry.name)) {
        files.set(target, Buffer.from(content.toString("utf8").replace(/\r\n?/g, "\n"), "utf8"));
      } else {
        files.set(target, content);
      }
    }
  }
}

function replaceOnce(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(`src/components/ui.tsx: expected one match for ${label}, found ${count}. No files were written.`);
  return source.replace(before, after);
}

async function main() {
  if (!(await exists(join(projectRoot, "package.json"))) || !(await exists(join(projectRoot, "src/app/api/desk/control/page.tsx")))) {
    throw new Error("این اسکریپت باید از ریشه مخزن Content Engine اجرا شود.");
  }

  for (const [source, destination] of moves) {
    if (!(await exists(join(projectRoot, source)))) throw new Error(`${source} پیدا نشد؛ نسخه main با نسخه مورد انتظار متفاوت است.`);
    if (await exists(join(projectRoot, destination))) throw new Error(`${destination} از قبل وجود دارد؛ برای جلوگیری از بازنویسی متوقف شد.`);
  }

  const telegramSource = await readText(join(projectRoot, "src/lib/use-telegram.ts"));
  if (!telegramSource.includes("webApp.expand();") || !telegramSource.includes("export function useTelegram()")) {
    throw new Error("ساختار use-telegram.ts با نسخه مورد انتظار مطابقت ندارد.");
  }

  const accessPath = join(projectRoot, "src/lib/access.ts");
  const accessSource = await readText(accessPath);
  const oldAuthorize = `export async function authorizeAdmin(request: Request, permission: Permission): Promise<Admin | null> {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return null;
  const admin = await getAdmin(userId);
  return admin && hasPermission(admin.role, permission) ? admin : null;
}`;
  const newAuthorize = `export async function authorizeAdmin(request: Request, permission: Permission): Promise<Admin | null> {
  const userId = verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "");
  if (!userId) return null;
  const admin = await getAdmin(userId);
  if (admin && hasPermission(admin.role, permission)) return admin;
  const projectId = request.headers.get("x-project-id")?.trim() || "content-engine";
  if (projectId !== "content-engine") return null;
  const rows = await db()\`
    SELECT m.telegram_user_id, m.display_name, m.role
    FROM project_members m
    INNER JOIN workspace_projects p ON p.id = m.project_id AND p.status = 'active'
    WHERE m.project_id = \${projectId}
      AND m.telegram_user_id = \${userId}
      AND m.enabled = TRUE
    LIMIT 1
  \` as unknown as Array<{ telegram_user_id: number | string; display_name: string; role: string }>;
  const member = rows[0];
  if (!member || !isRole(member.role)) return null;
  const projectAdmin: Admin = { id: Number(member.telegram_user_id), name: member.display_name || String(member.telegram_user_id), role: member.role as Role };
  return hasPermission(projectAdmin.role, permission) ? projectAdmin : null;
}`;
  if (accessSource.split(oldAuthorize).length - 1 !== 1) {
    const compact = accessSource.match(/export async function authorizeAdmin\([\s\S]*?\n\}/)?.[0] ?? "not found";
    throw new Error(`src/lib/access.ts: authorizeAdmin با ساختار مورد انتظار مطابقت ندارد. هیچ فایلی نوشته نشد. Found function:\n${compact}`);
  }

  const sourcesPath = join(projectRoot, "src/app/api/desk/sources/route.ts");
  const sourcesSource = await readText(sourcesPath);
  if ((sourcesSource.match(/isAuthorizedTelegramAdmin\(getInitData\(request\)\)/g) || []).length !== 4) {
    throw new Error("مسیر احراز هویت Sources در نسخه فعلی متفاوت است. هیچ فایلی نوشته نشد.");
  }

  const modelsPath = join(projectRoot, "src/app/api/desk/models/route.ts");
  const modelsSource = await readText(modelsPath);
  if ((modelsSource.match(/isAuthorizedTelegramAdmin\(getInitData\(request\)\)/g) || []).length !== 2) {
    throw new Error("مسیر احراز هویت AI Models در نسخه فعلی متفاوت است. هیچ فایلی نوشته نشد.");
  }

  const controlRoutePath = join(projectRoot, "src/app/desk/control/route.ts");
  let controlRoute = await readText(controlRoutePath);
  const oldControlImport = `import {
  authorizeAdmin,
  deleteAdmin,
  hasPermission,
  isRole,
  listAdmins,
  logActivity,
  permissionsFor,
  upsertAdmin,
  type Admin,
  type Permission
} from "@/lib/access";`;
  const newControlImport = `import {
  authorizeAdmin,
  deleteAdmin,
  getAdmin,
  hasPermission,
  isRole,
  listAdmins,
  logActivity,
  permissionsFor,
  upsertAdmin,
  type Admin,
  type Permission
} from "@/lib/access";`;
  if (controlRoute.split(oldControlImport).length - 1 !== 1) {
    throw new Error("importهای Control API با نسخه مورد انتظار متفاوت‌اند. هیچ فایلی نوشته نشد.");
  }
  controlRoute = controlRoute.replace(oldControlImport, newControlImport);
  controlRoute = replaceOnce(controlRoute, 'const canAdmins = hasPermission(admin.role, "admins.manage");', 'const workspaceAdmin = await getAdmin(admin.id);\n    const canAdmins = Boolean(workspaceAdmin && hasPermission(workspaceAdmin.role, "admins.manage"));', "workspace-level admin list protection");
  const adminPermissionGuard = `const denied = need(admin, "admins.manage");
      if (denied) return denied;`;
  const workspacePermissionGuard = `const workspaceAdmin = await getAdmin(admin.id);
      if (!workspaceAdmin || !hasPermission(workspaceAdmin.role, "admins.manage")) return fail("مدیریت کاربران فقط از تنظیمات Workspace امکان‌پذیر است.", 403);
      const denied = need(workspaceAdmin, "admins.manage");
      if (denied) return denied;`;
  if (controlRoute.split(adminPermissionGuard).length - 1 !== 2) {
    throw new Error("بخش مدیریت مدیران در Control API با نسخه مورد انتظار متفاوت است. هیچ فایلی نوشته نشد.");
  }
  controlRoute = controlRoute.replaceAll(adminPermissionGuard, workspacePermissionGuard);
  controlRoute = controlRoute.replace('upsertAdmin(admin, {', 'upsertAdmin(workspaceAdmin, {');
  controlRoute = controlRoute.replace('deleteAdmin(admin, Number(payload.userId))', 'deleteAdmin(workspaceAdmin, Number(payload.userId))');

  const controlClientPath = join(projectRoot, "src/app/api/desk/control/control-client.tsx");
  let controlClient = await readText(controlClientPath);
  controlClient = replaceOnce(controlClient, '    { key: "admins", label: "مدیران" },\n', '', "project admin tab removal");
  controlClient = replaceOnce(controlClient, '<h1>مقصدها، قوانین و دسترسی‌ها</h1>', '<h1>مقصدها و قوانین انتشار</h1>', "project control heading");
  controlClient = replaceOnce(controlClient, '<Shell title="مقصدها و دسترسی‌ها" busy={loading || busy}>', '<Shell title="مقصدها و قوانین" busy={loading || busy}>', "project control title");

  const uiPath = join(projectRoot, "src/components/ui.tsx");
  let ui = await readText(uiPath);
  const oldNav = `const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/desk", label: "میز خبر", icon: "news" },
  { href: "/desk/sources", label: "منابع خبری", icon: "rss" },
  { href: "/desk/models", label: "مدل‌های AI", icon: "cpu" },
  { href: "/desk/control", label: "مقصدها و دسترسی‌ها", icon: "sliders" }
];`;
  const newNav = `const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/projects/content-engine", label: "نمای کلی پروژه", icon: "grid" },
  { href: "/desk", label: "صف خبرها", icon: "news" },
  { href: "/desk/sources", label: "منابع خبری", icon: "rss" },
  { href: "/desk/models", label: "مدل‌های AI", icon: "cpu" },
  { href: "/desk/control", label: "مقصدها و قوانین", icon: "sliders" }
];`;
  ui = replaceOnce(ui, oldNav, newNav, "project navigation");
  ui = replaceOnce(ui, '<Link href="/" className="ce-brand">', '<Link href="/projects/content-engine" className="ce-brand">', "project brand destination");
  ui = replaceOnce(ui, '<span className="ce-brand-name"><b>Content Engine</b><span>Personal workspace</span></span>', '<span className="ce-brand-name"><b>Gaming &amp; Tech News</b><span>Project Workspace</span></span>', "project brand label");
  ui = replaceOnce(ui, 'const isActive = (href: string) => (href === "/desk" ? pathname === "/desk" : pathname.startsWith(href));', 'const isActive = (href: string) => (href === "/projects/content-engine" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));', "navigation active state");
  ui = replaceOnce(ui, '<Link href="/desk" className="ce-crumb-hide">Content Engine</Link>', '<Link href="/projects/content-engine" className="ce-crumb-hide">Gaming &amp; Tech News</Link>', "project breadcrumb");

  await collect(payloadRoot);
  if (!files.has("src/app/page.tsx") || !files.has("src/lib/use-telegram.ts") || !files.has("db/migrations/20261213_workspace_projects.sql")) {
    throw new Error("بسته ناقص است؛ فایل‌های ضروری پیدا نشدند.");
  }

  const patchedSources = sourcesSource
    .replace('import { isAuthorizedTelegramAdmin } from "@/lib/telegram-webapp-auth";', 'import { authorizeAdmin } from "@/lib/access";')
    .replaceAll('if (!isAuthorizedTelegramAdmin(getInitData(request))) return unauthorized();', 'if (!(await authorizeAdmin(request, "sources.manage"))) return unauthorized();');
  const patchedModels = modelsSource
    .replace('import { isAuthorizedTelegramAdmin } from "@/lib/telegram-webapp-auth";', 'import { authorizeAdmin } from "@/lib/access";')
    .replaceAll('if (!isAuthorizedTelegramAdmin(getInitData(request))) return unauthorized();', 'if (!(await authorizeAdmin(request, "models.manage"))) return unauthorized();');
  if ((patchedSources.match(/authorizeAdmin\(request, "sources.manage"\)/g) || []).length !== 4 ||
      (patchedModels.match(/authorizeAdmin\(request, "models.manage"\)/g) || []).length !== 2) {
    throw new Error("جایگزینی کنترل دسترسی APIها کامل نشد. هیچ فایلی نوشته نشد.");
  }

  for (const [source, destination] of moves) {
    const from = join(projectRoot, source);
    const to = join(projectRoot, destination);
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
  }

  for (const [path, content] of files) {
    const target = join(projectRoot, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  await writeFile(accessPath, accessSource.replace(oldAuthorize, newAuthorize));
  await writeFile(sourcesPath, patchedSources);
  await writeFile(modelsPath, patchedModels);
  await writeFile(join(projectRoot, "src/app/api/desk/control/route.ts"), controlRoute);
  await writeFile(join(projectRoot, "src/app/desk/control/control-client.tsx"), controlClient);
  await writeFile(uiPath, ui);

  console.log(`Workspace & Projects foundation installed (${files.size + 4} files).`);
  console.log("Moved Control UI to /desk/control and its API to /api/desk/control.");
  console.log("Workspace administrators now have a separate management page; project members stay inside their project.");
  console.log("Telegram fullscreen is requested when the Mini App client supports it; expand() remains as fallback.");
  console.log("Run npm run typecheck and npm run build before deploying.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
