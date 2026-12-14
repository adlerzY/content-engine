const { test, before, beforeEach, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { sql, setup, close } = require("./local-db.cjs");
const jose = require("jose");

const origin = "https://desk.example";
Object.assign(process.env, {
  APP_BASE_URL: origin, TELEGRAM_LOGIN_CLIENT_ID: "321", TELEGRAM_LOGIN_CLIENT_SECRET: "dummy-client",
  TELEGRAM_WEBHOOK_SECRET: "dummy-hook", TELEGRAM_ADMIN_ID: "999", DATABASE_URL: "offline",
  TELEGRAM_BOT_TOKEN: "test", TELEGRAM_CHANNEL_ID: "", TELEGRAM_ADMIN_CHAT_ID: ""
});
mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected network request"); });
const news = require("@/lib/news-engine");
const auth = require("@/lib/browser-session");
const login = require("@/lib/telegram-login");
const channel = require("@/lib/telegram-source");
const { authorizeProject } = require("@/lib/workspaces");
const { tickWorkflows } = require("@/lib/workflow/executor");
const { destinationDraft } = require("@/lib/workflow/outputs");
const authRoute = require("@/app/api/auth/[action]/route");
const queueRoute = require("@/app/api/projects/[projectId]/queue/route");
const webhook = require("@/app/api/telegram/webhook/route");

before(async () => {
  await setup();
  await channel.ensureChannelSchema();
});
beforeEach(async () => {
  await sql.query("TRUNCATE TABLE articles, graph_connections, graph_runs, telegram_source_posts, article_dedup_registry, browser_sessions, login_limits CASCADE");
  await sql.query("UPDATE project_members SET enabled = true");
  await sql.query("UPDATE workspace_projects SET status = 'active'");
  await sql.query("DELETE FROM destinations WHERE id <> 'd'");
  await sql.query("UPDATE destinations SET chat_id = '@notmine' WHERE id = 'd'");
});
after(close);
const request = (method, headers = {}, target = "/api/auth/session") =>
  new Request(origin + target, { method, headers: { origin, "sec-fetch-site": "same-origin", ...headers } });
const action = (action) => ({ params: Promise.resolve({ action }) });
const sign = (keys, nonce, issuer = "https://oauth.telegram.org") =>
  new jose.SignJWT({ id: 42, nonce }).setProtectedHeader({ alg: "RS256", kid: "local" })
    .setIssuer(issuer).setAudience("321").setSubject("999").setIssuedAt().setExpirationTime("2m").sign(keys.privateKey);

test("OIDC binds the issuer, audience, signature and nonce to the Telegram profile", async () => {
  const keys = await jose.generateKeyPair("RS256");
  const signed = await sign(keys, "n");
  const resolve = async () => keys.publicKey;
  assert.equal(await login.verifiedTelegramId(signed, "321", "n", resolve), 42);
  await assert.rejects(login.verifiedTelegramId(signed, "321", "other", resolve));
  await assert.rejects(login.verifiedTelegramId(signed, "322", "n", resolve));
  await assert.rejects(login.verifiedTelegramId(signed.slice(0, -5) + "dummy", "321", "n", resolve));
  await assert.rejects(login.verifiedTelegramId(await sign(keys, "n", "https://elsewhere.test"), "321", "n", resolve));
});

function signedMiniAppData() {
  const time = String(Math.floor(Date.now() / 1000));
  const user = JSON.stringify({ id: 42 });
  const key = createHmac("sha256", "WebAppData").update("test").digest();
  const hash = createHmac("sha256", key).update("auth_date=" + time + "\nuser=" + user).digest("hex");
  return new URLSearchParams({ auth_date: time, user, hash });
}

test("Mini App still requires valid signed initData", async () => {
  const data = signedMiniAppData();
  const read = () => auth.requestUserId(request("GET", { "x-telegram-init-data": data.toString() }));
  assert.equal(await read(), 42);
  data.set("user", JSON.stringify({ id: 999 }));
  assert.equal(await read(), null);
});

test("browser login, single-use state, CSRF, project isolation, revocation and logout", async (t) => {
  assert.equal((await authRoute.POST(request("POST", { origin: "https://elsewhere.test" }), action("login"))).status, 403);
  const start = await authRoute.POST(request("POST"), action("login"));
  assert.equal(start.status, 303);
  const loc = new URL(start.headers.get("location"));
  const seed = start.cookies.get(auth.FLOW_COOKIE).value;
  const proof = auth.loginProof(seed);
  assert.equal(loc.searchParams.get("code_challenge"), proof.challenge);
  assert.equal(loc.searchParams.get("nonce"), proof.nonce);
  const keys = await jose.generateKeyPair("RS256");
  const jwk = { ...await jose.exportJWK(keys.publicKey), kid: "local", alg: "RS256" };
  let exchanges = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url) === "https://oauth.telegram.org/.well-known/jwks.json") return Response.json({ keys: [jwk] });
    assert.equal(String(url), "https://oauth.telegram.org/token");
    assert.equal(options.body.get("code_verifier"), proof.verifier);
    exchanges++;
    return Response.json({ id_token: await sign(keys, proof.nonce) });
  });
  const callback = (state) => authRoute.GET(request("GET", { cookie: auth.FLOW_COOKIE + "=" + seed },
    "/api/auth/callback?code=dummy&state=" + state), action("callback"));
  assert.equal((await callback("other")).cookies.has(auth.SESSION_COOKIE), false);
  const result = await callback(loc.searchParams.get("state"));
  assert.equal(result.headers.get("location"), origin + "/");
  const session = result.cookies.get(auth.SESSION_COOKIE);
  assert.ok(session.httpOnly && session.secure && session.sameSite === "lax");
  assert.equal((await callback(proof.state)).cookies.has(auth.SESSION_COOKIE), false);
  assert.equal(exchanges, 1);
  assert.equal(await auth.issueSession(777, ""), null);
  const cookie = auth.SESSION_COOKIE + "=" + session.value;
  const bootstrap = await (await authRoute.GET(request("GET", { cookie }), action("session"))).json();
  assert.ok(bootstrap.proof && !JSON.stringify(bootstrap).includes(session.value));
  const headers = { cookie, "x-telegram-init-data": bootstrap.proof };
  assert.equal(await auth.requestUserId(request("GET", { cookie })), null);
  assert.equal(await auth.requestUserId(request("GET", { "x-telegram-init-data": bootstrap.proof })), null);
  assert.equal(await auth.requestUserId(request("POST", { ...headers, origin: "https://elsewhere.test" })), null);
  assert.equal(await auth.requestUserId(request("POST", headers)), 42);
  assert.equal((await authorizeProject(request("GET", headers), "queue.view", "p")).id, 42);
  assert.equal(await authorizeProject(request("GET", headers), "queue.publish", "p"), null);
  assert.equal(await authorizeProject(request("GET", headers), "queue.view", "q"), null);
  await sql.query("UPDATE project_members SET enabled = false WHERE telegram_user_id = 42");
  assert.equal(await authorizeProject(request("GET", headers), "queue.view", "p"), null);
  assert.equal((await authRoute.POST(request("POST", headers), action("logout"))).status, 200);
  assert.equal(await auth.requestUserId(request("GET", headers)), null);
  assert.equal((await sql.query("SELECT * FROM browser_sessions")).length, 0);
});

test("expiry and the login rate limit are enforced by the database", async () => {
  const token = await auth.issueSession(42, "");
  const cookie = auth.SESSION_COOKIE + "=" + token;
  assert.ok(await auth.browserSession(request("GET", { cookie }), true));
  await sql.query("UPDATE browser_sessions SET expires_at = NOW() - INTERVAL '1 second'");
  assert.equal(await auth.browserSession(request("GET", { cookie }), true), null);
  const seed = await auth.beginLogin(request("POST"));
  await sql.query("UPDATE login_limits SET attempts = 60");
  assert.equal(await auth.beginLogin(request("POST")), null);
  await sql.query("UPDATE browser_sessions SET expires_at = NOW() - INTERVAL '1 second'");
  assert.equal(await auth.consumeLogin(seed), false);
});

const post = {
  date: Math.floor(Date.now() / 1000), chat: { type: "channel", id: -1001234567890, username: "ExampleNews" },
  message_id: 4, caption: "Wowhead\nExample", photo: [{ file_id: "small" }, { file_id: "large" }]
};

test("a channel must be managed by the operator and the desk bot", async (t) => {
  const admins = new Set([321]);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { user_id } = JSON.parse(options.body);
    const result = url.endsWith("/getChat") ? post.chat : url.endsWith("/getMe") ? { id: 321 }
      : { status: admins.has(user_id) ? "administrator" : "member" };
    return Response.json({ ok: true, result });
  });
  await assert.rejects(channel.inspectChannel("@ExampleNews", "p", 42));
  admins.add(42);
  const ref = await channel.inspectChannel("@ExampleNews", "p", 42);
  assert.equal(channel.channelRef(ref), String(post.chat.id));
  admins.delete(321);
  await assert.rejects(channel.inspectChannel(ref, "p", 42));
});

async function publishGraph(project, source, destinations) {
  const id = "c-" + project;
  const version = "version-" + project;
  const graph = {
    rootConnectionId: id, deliveryPolicy: "per_destination",
    nodes: [source, ...destinations].map((refId, index) => ({
      kind: index ? "destination" : "source", name: refId, id: refId, refId, componentId: refId,
      connectionId: id, config: {}, runtime: { retries: 0, onError: "fail", timeoutSeconds: 0 }
    })),
    edges: destinations.map((to) => ({ from: source, to, branch: "always" }))
  };
  await sql`INSERT INTO graph_connections(id, project_id, name, published_version_id)
            VALUES (${id}, ${project}, 'sample', ${version})`;
  await sql`INSERT INTO graph_versions (id, project_id, connection_id, version, hash, snapshot)
            VALUES (${version}, ${project}, ${id}, 1, 'hash', ${JSON.stringify(graph)})`;
}

test("channel webhook through queue to two independent drafts, early and late edits", async () => {
  const inbound = async (secret, id, item) => webhook.POST(new Request(origin + "/api/telegram/webhook", {
    method: "POST", headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify({ update_id: id, [item.edit_date ? "edited_channel_post" : "channel_post"]: item })
  }));
  assert.equal((await inbound("bad", 1, post)).status, 401);
  assert.equal(await channel.receiveChannelPost(1, post), 0);
  await sql.query("INSERT INTO destinations VALUES ('alt','p',true,'Secondary','@secondary')");
  await publishGraph("p", "s", ["d", "alt"]);
  assert.equal(await channel.receiveChannelPost(3, { ...post, has_protected_content: true }), 0);
  assert.equal((await inbound("dummy-hook", 1, post)).status, 200);
  assert.equal(await channel.receiveChannelPost(1, post), 0);
  const edited = { ...post, edit_date: post.date + 1, caption: "WoW\nedited" };
  assert.equal((await inbound("dummy-hook", 2, edited)).status, 200);
  assert.equal(await channel.receiveChannelPost(1, post), 0);
  assert.equal((await news.flushChannelSource("p")).inserted, 1);
  assert.equal(await channel.receiveChannelPost(3, { ...post, edit_date: post.date + 2, caption: "Late" }), 0);
  const [article] = await sql.query("SELECT * FROM articles");
  assert.equal(article.source_excerpt, "edited");
  assert.equal(article.workflow_media[0].fileId, "large");
  assert.equal((await news.processNextNewsArticle("p")).processed, true);
  assert.equal((await tickWorkflows("p")).failed, false);
  const drafts = await sql.query("SELECT * FROM articles WHERE workflow_parent_id IS NOT NULL ORDER BY workflow_destination_id");
  assert.deepEqual(drafts.map((d) => d.workflow_destination_id), ["alt", "d"]);
  assert.ok(drafts.every((d) => d.status === "pending_review" && d.workflow_parent_id === article.id));
  assert.equal(drafts[0].workflow_media[0].fileId, "large");
  assert.deepEqual(drafts[0].workflow_tags, ["source.telegram", "media.image"]);
  const detail = await queueRoute.GET(request("GET", { "x-telegram-init-data": signedMiniAppData().toString() },
    "/api/projects/p/queue?id=" + drafts[0].id), { params: Promise.resolve({ projectId: "p" }) });
  assert.equal(detail.status, 200);
  const output = (await detail.json()).article;
  assert.equal(output.project_status, "active");
  assert.deepEqual(output.targets, [{ name: "Secondary", enabled: true }]);
  assert.deepEqual(output.media_kinds, ["image"]);
  assert.equal(output.workflow_media, undefined);
  assert.throws(() => destinationDraft({ refId: "d", config: { publisherBotId: "someone-else" } },
    { title: "WoW", body: "edited", media: drafts[0].workflow_media }), /بات/);
  assert.equal((await sql.query("SELECT * FROM article_deliveries")).length, 0);
});

test("albums wait for all parts, filter applies, processed payloads are cleared", async () => {
  await publishGraph("p", "s", ["d"]);
  const album = { ...post, media_group_id: "42", caption: "New\nalbum", message_id: 6 };
  assert.equal(await channel.receiveChannelPost(4, album), 1);
  assert.equal(await channel.receiveChannelPost(5, { ...album, message_id: 7, caption: "", photo: undefined, video: { file_id: "movie" } }), 1);
  assert.equal(await news.flushChannelSource("p"), null);
  await sql.query("UPDATE telegram_source_posts SET ready_at = NOW()");
  assert.equal((await news.flushChannelSource("p")).inserted, 1);
  const [item] = await sql.query("SELECT * FROM articles WHERE source_title = 'New'");
  assert.equal(item.workflow_media.length, 2);
  assert.equal(item.workflow_media[1].fileId, "movie");
  assert.equal(await channel.receiveChannelPost(6, { ...post, message_id: 8, caption: "sponsor" }), 1);
  await news.flushChannelSource("p");
  assert.equal((await sql.query("SELECT * FROM articles WHERE status='filtered'")).length, 1);
  assert.equal((await sql.query("SELECT * FROM telegram_source_posts WHERE content <> '' OR media IS NOT NULL")).length, 0);
});

test("shared channels route per project and ignore the project's own destination", async () => {
  await sql.query("INSERT INTO destinations VALUES ('d2','q',true,'Other','@other')");
  await publishGraph("p", "s", ["d"]);
  await publishGraph("q", "s2", ["d2"]);
  assert.equal(await channel.receiveChannelPost(7, { ...post, message_id: 9 }), 2);
  await sql.query("UPDATE destinations SET chat_id='@examplenews' WHERE id='d'");
  assert.equal(await channel.receiveChannelPost(8, { ...post, message_id: 10 }), 1);
  const rows = await sql.query("SELECT project_id FROM telegram_source_posts WHERE message_id=10");
  assert.deepEqual(rows, [{ project_id: "q" }]);
  await sql.query("UPDATE workspace_projects SET status='paused' WHERE id='q'");
  assert.equal(await channel.receiveChannelPost(9, { ...post, message_id: 11 }), 0);
});
