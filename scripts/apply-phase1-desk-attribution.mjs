import { readFile, writeFile } from "node:fs/promises";

const files = new Map();
const changed = new Set();

async function load(path) {
  if (!files.has(path)) files.set(path, await readFile(path, "utf8"));
  return files.get(path);
}

async function replaceOnce(path, before, after, description) {
  const source = await load(path);
  if (source.includes(after)) return;

  const occurrences = source.split(before).length - 1;
  if (occurrences !== 1) {
    throw new Error(`${path}: expected one occurrence for ${description}, found ${occurrences}. No files were written.`);
  }

  files.set(path, source.replace(before, after));
  changed.add(path);
}

// Validate every expected source pattern in memory before writing any file.
await replaceOnce(
  "src/app/api/desk/route.ts",
  "  id: string;\n  link: string;\n  source_title: string;",
  "  id: string;\n  link: string;\n  source_name?: string | null;\n  source_title: string;",
  "include source attribution in the desk article type"
);
await replaceOnce(
  "src/app/api/desk/route.ts",
  "            SELECT id, source_title, source_excerpt, draft_title, draft_body,\n                   link, ai_mode,",
  "            SELECT id, origin_source_name AS source_name, source_title, source_excerpt, draft_title, draft_body,\n                   link, ai_mode,",
  "return the origin source name in the news desk payload"
);
await replaceOnce(
  "src/app/api/desk/route.ts",
  "        COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected_count,",
  "        COUNT(*) FILTER (WHERE status IN ('rejected', 'filtered'))::int AS rejected_count,",
  "count keyword-filtered items inside the archive tab"
);
await replaceOnce(
  "src/app/api/desk/route.ts",
  "                status NOT IN ('published', 'rejected')\n                OR id IN (\n                  SELECT id\n                  FROM articles\n                  WHERE source_key = 'wowhead'\n                    AND status IN ('published', 'rejected')\n                  ORDER BY updated_at DESC, created_at DESC\n                  LIMIT 40\n                )",
  "                status NOT IN ('published', 'rejected', 'filtered')\n                OR id IN (\n                  SELECT id\n                  FROM (\n                    SELECT id,\n                           ROW_NUMBER() OVER (\n                             PARTITION BY origin_source_id\n                             ORDER BY updated_at DESC, created_at DESC\n                           ) AS terminal_position\n                    FROM articles\n                    WHERE source_key = 'wowhead'\n                      AND status IN ('published', 'rejected', 'filtered')\n                  ) AS recent_terminal\n                  WHERE terminal_position <= 40\n                )",
  "limit the main desk to 40 terminal stories per source"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  "  id: string;\n  source_title: string;\n  source_excerpt: string | null;",
  "  id: string;\n  source_title: string;\n  source_name?: string | null;\n  source_excerpt: string | null;",
  "add source attribution to the UI article type"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  'const ARCHIVE_GROUP = ["rejected", "superseded"];',
  'const ARCHIVE_GROUP = ["rejected", "superseded", "filtered"];',
  "show keyword-filtered stories in the archive tab"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  '    rejected: "رد شده",',
  '    rejected: "رد شده",\n    filtered: "فیلتر شد",',
  "label keyword-filtered stories distinctly"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  "<small>Wowhead · {article.ai_mode === \"gemini\" ? \"پیش‌نویس AI\" : \"متن منبع\"}</small>",
  "<small>{article.source_name || \"منبع خبری\"} · {article.ai_mode === \"gemini\" ? \"پیش‌نویس AI\" : \"متن منبع\"}</small>",
  "show the actual source on each news row"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  "<p className=\"desk-kicker\">Content Engine</p>\n            <h1>اتاق خبر</h1>",
  "<p className=\"desk-kicker\">Content Engine</p>\n            <a className=\"desk-kicker\" href=\"/desk/sources\">مدیریت منابع خبری</a>\n            <h1>اتاق خبر</h1>",
  "add navigation to source management"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  "<b>Wowhead</b>",
  "<b>{selectedArticle.source_name || \"منبع خبری\"}</b>",
  "show the actual source in the article detail"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  "<span>Wowhead RSS</span>",
  "<span>منابع خبری</span>",
  "remove the single-source footer label"
);
await replaceOnce(
  "src/app/desk/desk-client.tsx",
  "    setArticles((current) => current.map((item) => item.id === article.id ? article : item));",
  "    setArticles((current) => current.map((item) => item.id === article.id ? { ...article, source_name: article.source_name || item.source_name } : item));",
  "preserve source attribution after review actions"
);
await replaceOnce(
  "src/lib/telegram.ts",
  "منبع اصلی: Wowhead</a>",
  "منبع اصلی</a>",
  "make published Telegram attribution source-neutral"
);

for (const path of changed) {
  await writeFile(path, files.get(path), "utf8");
  console.log(`Updated ${path}`);
}
if (changed.size === 0) console.log("Desk source attribution is already up to date.");
