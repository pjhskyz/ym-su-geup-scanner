// netlify/functions/trade-prelim.mjs
// 품목별 10일 단위 잠정치(TRASS) 보관소 — 유료 회원 자료라 공개 저장소(GitHub)에 두지 않고 Netlify Blobs 에만 둔다.
//   GET  /.netlify/functions/trade-prelim                          → 승인된 회원에게 저장된 자료
//   POST /.netlify/functions/trade-prelim {action:'save', entries} → 관리자만. 기존 자료에 합쳐 저장
//   POST /.netlify/functions/trade-prelim {action:'undo'}          → 관리자만. 직전 저장 전으로(한 번 더 누르면 다시 원래대로)
// 배포 미리보기에서 올린 값이 운영 자료에 섞이지 않도록 운영이 아닌 배포는 다른 보관소를 쓴다.

import L from "../../auth/auth_logic.js";
import P from "../../trade_prelim_logic.js";
import { getStore } from "../lib/blobs.mjs";
import { crossOrigin, currentUser, json } from "../lib/identity.mjs";
import { ramenWorld } from "../lib/ramen-world.mjs";

const MAX_BODY = 1024 * 1024;
const TRIES = 3;

export const storeName = (context) =>
  context && context.deploy && context.deploy.context === "production" ? "trade-prelim" : "trade-prelim-preview";

async function read(store, key) {
  const found = await store.getWithMetadata(key, { type: "json" });
  return found && found.data ? { data: found.data, etag: found.etag } : { data: null, etag: null };
}

// 읽은 뒤 다른 사람이 먼저 저장했으면 다시 읽어 합친다. change 는 {data, previous} 또는 {error, status} 를 돌려준다.
async function update(store, change) {
  for (let i = 0; i < TRIES; i++) {
    const { data, etag } = await read(store, "data");
    const next = await change(data);
    if (next.error) return next;
    const result = await store.setJSON("data", next.data, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
    if (result && result.modified === false) continue;
    await store.setJSON("previous", next.previous || P.emptyStore());
    return next;
  }
  return { error: "다른 저장과 겹쳤습니다. 잠시 뒤 다시 저장해 주세요.", status: 409 };
}

const view = (data, admin) => {
  const kept = data || P.emptyStore();
  return { updated_at: kept.updated_at, codes: kept.codes, can_edit: admin, ...(admin ? { log: kept.log || [] } : {}) };
};

export default async (req, context) => {
  const me = await currentUser(req, { fresh: req.method !== "GET" });
  if (!me) return json({ error: "로그인이 필요합니다." }, 401);
  if (!L.canView(me.roles)) return json({ error: "승인된 회원만 볼 수 있습니다." }, 403);
  const admin = L.isAdmin(me.roles);

  try {
    const store = getStore({ name: storeName(context), consistency: "strong" });
    if (new URL(req.url).searchParams.get('view')==='ramen') return await ramenWorld(req,store,admin);
    if (req.method === "GET") return json(view((await read(store, "data")).data, admin));
    if (req.method !== "POST") return json({ error: "지원하지 않는 요청입니다." }, 405);

    const blocked = crossOrigin(req);
    if (blocked) return json({ error: blocked }, 403);
    if (!admin) return json({ error: "관리자만 올릴 수 있습니다." }, 403);
    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: "한 번에 올리기에는 자료가 너무 큽니다. 나눠서 올려 주세요." }, 413);
    let body = null;
    try { body = JSON.parse(text); } catch { return json({ error: "요청 형식이 맞지 않습니다." }, 400); }

    if (body && body.action === "save") {
      const reason = P.refuse(body.entries, Date.now());
      if (reason) return json({ error: reason }, 400);
      const saved = await update(store, async (data) => ({ data: P.merge(data, body.entries, new Date().toISOString()), previous: data }));
      return saved.error ? json({ error: saved.error }, saved.status) : json({ ok: true, ...view(saved.data, true) });
    }
    if (body && body.action === "undo") {
      const undone = await update(store, async (data) => {
        const { data: previous } = await read(store, "previous");
        return previous && data ? { data: previous, previous: data } : { error: "되돌릴 저장이 없습니다.", status: 400 };
      });
      return undone.error ? json({ error: undone.error }, undone.status) : json({ ok: true, ...view(undone.data, true) });
    }
    return json({ error: "지원하지 않는 요청입니다." }, 400);
  } catch (error) {
    console.error("trade-prelim", error);
    return json({ error: "잠정치 보관소에 연결하지 못했습니다." }, 502);
  }
};
