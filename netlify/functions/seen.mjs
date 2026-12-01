// netlify/functions/seen.mjs
// 마지막 접속일 기록 — 승인된 회원이 화면을 열면 브라우저가 하루에 한 번 호출한다.
//   POST /.netlify/functions/seen   → 오늘(한국 시간) 처음이면 그 회원의 user_metadata.last_seen 에 시각을 적는다.
// 기록은 회원 관리 화면(관리자 전용)의 '마지막 접속일'로만 보여 준다. 다른 회원에게는 내보내지 않는다.
// 권한(app_metadata.roles)이 든 칸은 건드리지 않도록 user_metadata 에만 쓴다.
import L from "../../auth/auth_logic.js";
import { adminCall, crossOrigin, currentUser, identityOf, json } from "../lib/identity.mjs";

// 접속일을 적은 뒤 권한 칸(app_metadata)에서 항목이 사라졌는지 본다.
// (관리자가 같은 순간에 권한을 바꾼 경우는 항목은 그대로이고 값만 달라지므로 여기에 걸리지 않는다.)
const lostKeys = (before, after) => Object.keys(before || {}).filter(key => !(key in (after || {})));

export default async (req) => {
  if (req.method !== "POST") return json({ error: "지원하지 않는 요청입니다." }, 405);
  const blocked = crossOrigin(req);
  if (blocked) return json({ error: blocked }, 403);

  const me = await currentUser(req);
  if (!me || !L.canView(me.roles)) return json({ error: "로그인이 필요합니다." }, 401);

  const identity = identityOf(req);
  if (!identity.token) return json({ error: "Netlify Identity 관리 권한을 받지 못했습니다." }, 503);

  try {
    const path = `/admin/users/${encodeURIComponent(me.id)}`;
    const before = await (await adminCall(identity, path)).json();
    const now = new Date();
    const today = L.dayKST(now.getTime());
    const metadata = before.user_metadata || {};
    if (L.dayKST(metadata.last_seen) === today) return json({ ok: true, day: today, updated: false });

    const after = await (await adminCall(identity, path, {
      method: "PUT",
      body: JSON.stringify({ user_metadata: { ...metadata, last_seen: now.toISOString() } }),
    })).json();

    // 접속일만 적었는데 권한 칸의 항목이 사라졌다면 Identity 가 예상과 다르게 동작한 것이다.
    // 회원이 접근 권한을 잃지 않도록 원래 값으로 되돌리고 실패로 알린다.
    if (lostKeys(before.app_metadata, after.app_metadata).length) {
      await adminCall(identity, path, { method: "PUT", body: JSON.stringify({ app_metadata: before.app_metadata }) });
      return json({ error: "접속일 기록 중 권한 정보가 지워져 원래대로 되돌렸습니다." }, 500);
    }
    return json({ ok: true, day: today, updated: true });
  } catch (error) {
    return json({ error: String(error.message || error) }, 502);
  }
};
