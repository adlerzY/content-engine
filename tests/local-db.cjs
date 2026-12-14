// Resolve the Next.js @/ alias and compile only application TS, using the
// project's compiler. Node 22.15+ supports synchronous module hooks.
const { readFileSync, existsSync } = require("node:fs");
const { resolve, sep } = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { registerHooks } = require("node:module");
const { mock } = require("node:test");
const ts = require("typescript");
const { PGlite } = require("@electric-sql/pglite");

const src = resolve(__dirname, "../src") + sep;
const root = pathToFileURL(src).href;
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith("@/")) name = pathToFileURL(resolve(src, name.slice(2))).href;
    if (name.startsWith(".") && context.parentURL?.startsWith(root)) {
      name = new URL(name, context.parentURL).href;
    }
    if (name.startsWith(root) && existsSync(fileURLToPath(name) + ".ts")) {
      return { shortCircuit: true, url: name + ".ts", format: "commonjs" };
    }
    return next(name, context);
  },
  load(url, context, next) {
    if (!url.startsWith(root) || !url.endsWith(".ts")) return next(url, context);
    const fileName = fileURLToPath(url);
    const source = ts.transpileModule(readFileSync(fileName, "utf8"), {
      fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true }
    }).outputText;
    return { format: "commonjs", source, shortCircuit: true };
  }
});

const pg = new PGlite();
const sql = (parts, ...params) => sql.query(parts.reduce((query, part, index) =>
  query + (index ? "$" + index : "") + part, ""), params);
sql.query = async (text, params = []) => (await pg.query(text, params)).rows;
sql.transaction = (build) => pg.transaction(async (tx) => {
  const commands = build({ query: (text, params) => () => tx.query(text, params) });
  const result = [];
  for (const command of commands) result.push((await command()).rows);
  return result;
});

mock.method(require("@/lib/db"), "db", () => sql);
module.exports = {
  sql,
  async setup() {
    const migrations = ["20261218_workflow_outputs", "20261219_browser_sessions", "20261220_telegram_sources"];
    await pg.exec(readFileSync(resolve(__dirname, "base.sql"), "utf8"));
    for (const migration of migrations) {
      await pg.exec(readFileSync(resolve(__dirname, "../db/migrations", migration + ".sql"), "utf8"));
    }
  },
  close: () => pg.close()
};
