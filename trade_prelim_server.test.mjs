// 품목별 잠정치 보관 Function 검증 — Identity 와 Netlify Blobs 응답은 가짜로 대신한다.
import test from "node:test";
import assert from "node:assert/strict";
import handler, { storeName } from "./netlify/functions/trade-prelim.mjs";
import { forget } from "./netlify/lib/identity.mjs";

const SITE = "https://scanner.example", EDGE = "https://blobs.example";
const IDS = { admin: "3f2b1c9e-7a44-4c1d-9b0e-5d6f7a8b9c0d", member: "11111111-2222-4333-8444-555555555555", pending: "22222222-2222-4333-8444-555555555555" };
const jwt = (sub) => ["x", Buffer.from(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url"), "sig"].join(".");
const PROD = { deploy: { context: "production" } };
const month = (() => { const d = new Date(Date.now() + 9 * 36e5); d.setUTCDate(0); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`; })();   // 지난달(항상 공표된 달)
const entry = (amount, extra = {}) => ({ hs: "190230", name: "라면", flow: "exp", month, span: "d20", amount, weight: 10, ...extra });

function world() {
  const real = globalThis.fetch, blobs = new Map(), puts = [];
  let version = 0, race = null;
  globalThis.netlifyIdentityContext = { url: `${SITE}/.netlify/identity`, token: "operator" };
  globalThis.netlifyBlobsContext = Buffer.from(JSON.stringify({ edgeURL: EDGE, uncachedEdgeURL: EDGE, siteID: "site", token: "blob-token", deployID: "deploy" })).toString("base64");
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input), headers = new Headers(options.headers), method = (options.method || "GET").toUpperCase();
    if (url.startsWith(`${SITE}/.netlify/identity/user`)) {
      const sub = JSON.parse(Buffer.from(headers.get("authorization").split(".")[1], "base64url").toString("utf8")).sub;
      const role = Object.keys(IDS).find((key) => IDS[key] === sub);
      return role ? Response.json({ id: sub, email: `${role}@x.com`, app_metadata: { roles: role === "pending" ? [] : [role] } }) : new Response("{}", { status: 401 });
    }
    assert.ok(url.startsWith(EDGE), `예상하지 못한 요청: ${url}`);
    assert.equal(headers.get("authorization"), "Bearer blob-token");
    const key = new URL(url).pathname;
    if (method === "GET") {
      const hit = blobs.get(key);
      return hit ? new Response(hit.body, { headers: { etag: hit.etag } }) : new Response("", { status: 404 });
    }
    assert.equal(method, "PUT");
    if (race && key.endsWith("/data")) { const run = race; race = null; run(blobs, key, `"v${++version}"`); }
    const hit = blobs.get(key), match = headers.get("if-match"), none = headers.get("if-none-match");
    if ((match && (!hit || hit.etag !== match)) || (none === "*" && hit)) return new Response("", { status: 412 });
    puts.push(key);
    blobs.set(key, { body: String(options.body), etag: `"v${++version}"` });
    return new Response("", { headers: { etag: blobs.get(key).etag } });
  };
  const call = (role, { method = "GET", body, origin = SITE, context = PROD } = {}) => {
    const headers = role ? { authorization: `Bearer ${jwt(IDS[role])}` } : {};
    if (method === "POST" && origin) headers.origin = origin;
    return handler(new Request(`${SITE}/.netlify/functions/trade-prelim`, { method, headers, body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined }), context);
  };
  return { blobs, puts, call, onRace: (fn) => { race = fn; }, restore: () => { globalThis.fetch = real; delete globalThis.netlifyIdentityContext; delete globalThis.netlifyBlobsContext; forget(); } };
}
const run = (fn) => async () => { const w = world(); try { await fn(w); } finally { w.restore(); } };

test("보관소: 운영 배포만 운영 이름을 쓴다", () => {
  assert.equal(storeName(PROD), "trade-prelim");
  assert.equal(storeName({ deploy: { context: "deploy-preview" } }), "trade-prelim-preview");
  assert.equal(storeName(undefined), "trade-prelim-preview");
});

test("읽기: 로그인 전 401, 승인 대기 403, 회원은 읽기만", run(async ({ call, puts }) => {
  assert.equal((await call(null)).status, 401);
  assert.equal((await call("pending")).status, 403);
  const empty = await (await call("member")).json();
  assert.deepEqual(empty, { updated_at: null, codes: {}, can_edit: false });
  assert.equal((await call("member", { method: "POST", body: { action: "save", entries: [entry(1)] } })).status, 403);
  assert.deepEqual(puts, []);
}));

test("저장: 관리자가 올린 값이 합쳐지고 회원에게 보인다", run(async ({ call, puts }) => {
  const first = await call("admin", { method: "POST", body: { action: "save", entries: [entry(50, { span: "d10" })] } });
  assert.equal(first.status, 200);
  await call("admin", { method: "POST", body: { action: "save", entries: [entry(100)] } });
  const seen = await (await call("member")).json();
  assert.deepEqual(seen.codes["190230"].exp[month], { d10: [50, 10], d20: [100, 10] });
  assert.equal(seen.log, undefined, "올린 기록은 관리자에게만");
  assert.equal((await (await call("admin")).json()).log.length, 2);
  assert.ok(puts.every((key) => key.includes("trade-prelim") && !key.includes("preview")));
}));

test("저장: 다른 사이트 요청·이상한 값·미공표 구간은 거절한다", run(async ({ call, puts }) => {
  const post = (body, extra) => call("admin", { method: "POST", body, ...extra });
  assert.equal((await post({ action: "save", entries: [entry(1)] }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ action: "save", entries: [entry(1)] }, { origin: null })).status, 403);
  assert.equal((await post({ action: "save", entries: [] })).status, 400);
  assert.equal((await post({ action: "save", entries: [entry(-1)] })).status, 400);
  assert.equal((await post({ action: "save", entries: [entry(1, { month: "209912" })] })).status, 400);
  assert.equal((await post("{")).status, 400);
  assert.equal((await post({ action: "지우기" })).status, 400);
  assert.equal((await post("x".repeat(1024 * 1024 + 1))).status, 413);
  assert.deepEqual(puts, []);
}));

test("되돌리기: 직전 저장 전으로, 한 번 더 누르면 원래대로", run(async ({ call }) => {
  const post = async (body) => (await call("admin", { method: "POST", body })).json();
  assert.equal((await call("admin", { method: "POST", body: { action: "undo" } })).status, 400);
  await post({ action: "save", entries: [entry(100)] });
  await post({ action: "save", entries: [entry(999)] });
  const amount = (body) => body.codes["190230"].exp[month].d20[0];
  assert.equal(amount(await post({ action: "undo" })), 100);
  assert.equal(amount(await post({ action: "undo" })), 999);
}));

test("동시 저장: 그 사이 바뀐 자료를 덮어쓰지 않고 다시 읽어 합친다", run(async ({ call, onRace }) => {
  await call("admin", { method: "POST", body: { action: "save", entries: [entry(100)] } });
  onRace((blobs, key, etag) => { const data = JSON.parse(blobs.get(key).body); data.codes["3304"] = { name: "화장품", exp: { [month]: { d20: [7, null] } } }; blobs.set(key, { body: JSON.stringify(data), etag }); });
  const saved = await (await call("admin", { method: "POST", body: { action: "save", entries: [entry(120)] } })).json();
  assert.equal(saved.codes["190230"].exp[month].d20[0], 120);
  assert.equal(saved.codes["3304"].exp[month].d20[0], 7);
}));

test("보관소 장애는 502 로 알린다", run(async ({ call }) => {
  const kept = globalThis.fetch, log = console.error;
  console.error = () => {};
  globalThis.fetch = async (url, options) => (String(url).startsWith(EDGE) ? new Response("", { status: 400 }) : kept(url, options));
  try { assert.equal((await call("member")).status, 502); } finally { globalThis.fetch = kept; console.error = log; }
}));
