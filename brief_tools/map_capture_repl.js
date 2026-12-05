/* 모닝 브리핑 "미국 증시 맵" 캡처 — Claude 앱 브라우저의 browser_repl 도구용.

   browser_repl 은 인쇄한 글을 5만 자까지만 돌려주므로 그림을 글자(base64)로 받을 수 없다. map_capture.js 는 이 도구에서 쓰지 않는다.
   대신 지도 캔버스의 픽셀을 화면 맨 위 층(자홍색 바탕)에 그대로 띄우고, 도구가 그 부분을 그림 파일로 찍어 주게 한다.
   지도 위에 뜬 안내 창이나 메뉴는 그 층 아래에 있으므로 그림에 들어가지 않는다. 화면의 다른 것은 누르지 않는다.

   아래 네 토막을 순서대로, 토막마다 browser_repl 을 한 번씩 불러 실행한다(한 번에 45초까지만 돌고, 그림 한 장을 받는 데 20초쯤 걸린다).
   - 1번은 그 줄 하나만 실행한다. tabs.create 는 연 화면의 구조를 통째로 인쇄하므로 짧은 화면을 먼저 연다.
   - 2번 결과에 "A tab.screenshot() of this view is <가로>x<세로> pixels."가 나온다. 그 두 수를 3번 첫 줄의 SHOT 에 넣는다.
     2번이 시간 초과로 끝나거나 MAP_READY 의 title 이 "S&P 500 Map"이 아니면(봇 확인 화면 등) 4번(정리)만 실행하고 그날은 건너뛴다.
   - 3번이 찍은 그림은 "[Image source: <경로>.png]"로 표시된다. 그 경로와 MAP_META 뒤의 JSON 한 줄을 brief_map.py attach 에 넘긴다.
     ("Preview:" 뒤에 따라오는 축소본 .jpg 는 쓰지 않는다.)
     그림에 지도 말고 다른 것이 겹쳐 보이면 3번을 다시 한다. MAP_META 에 error 가 있으면 캡처하지 못한 것이다.
   - 4번은 결과와 상관없이 마지막에 꼭 실행한다. */

// ==== 1. 탭 열기 ====
let mapTab = await browser.tabs.create("https://finviz.com/robots.txt");

// ==== 2. 지도 화면 준비 ====
const mapPage = mapTab.page;
await mapPage.goto("https://finviz.com/map.ashx?t=sec");
await mapPage.setViewportSize({ width: 1600, height: 1000 });
await mapPage.waitForFunction(() => {
  const canvas = document.querySelector('canvas.chart');
  return !!canvas && canvas.width >= 1000 && innerWidth >= 1500 && /initialized/.test(canvas.className);
}, null, { timeout: 15000 });
await mapPage.waitForTimeout(1000);
await mapPage.waitForTimeout(1000);
await mapPage.waitForTimeout(1000);
console.log("MAP_READY " + JSON.stringify(await mapPage.evaluate(() => ({ title: document.title, url: location.href }))));

// ==== 3. 찍기 ====
const SHOT = { width: 1389, height: 868 };   // 2번 결과에 나온 그림 크기로 바꾼다
const mapMeta = await mapPage.evaluate(async () => {
  const MARGIN = 8;
  const fail = why => ({ schema: 1, kind: 'finviz-map', error: why, url: location.href, title: document.title, text: document.body.innerText.slice(0, 160) });
  const source = document.querySelector('canvas.chart') || [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (!source || source.width < 600) return fail('no map canvas');
  const old = document.getElementById('ym-map-copy');
  if (old) old.remove();
  const box = source.getBoundingClientRect();
  const copy = new Image();
  try { copy.src = source.toDataURL('image/png'); } catch (error) { return fail('cannot read canvas'); }
  await copy.decode();
  copy.style.cssText = `display:block;position:absolute;left:${MARGIN}px;top:${MARGIN}px;width:${box.width}px;height:${box.height}px;max-width:none;max-height:none;margin:0;`;
  const layer = document.createElement('dialog');
  layer.id = 'ym-map-copy';
  layer.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#ff00ff;overflow:hidden;';
  layer.appendChild(copy);
  document.body.appendChild(layer);
  layer.showModal();
  return { schema: 1, kind: 'finviz-map', url: location.href, title: document.title, captured_at: new Date().toISOString().slice(0, 16) + 'Z',
    width: Math.round(box.width), height: Math.round(box.height), view: innerWidth, margin: MARGIN };
});
console.log("MAP_META " + JSON.stringify(mapMeta));
if (!mapMeta.error) {
  const ratio = SHOT.width / mapMeta.view;
  const right = Math.min(SHOT.width - 2, Math.ceil((mapMeta.width + 2 * mapMeta.margin) * ratio) + 2);
  const bottom = Math.min(SHOT.height - 2, Math.ceil((mapMeta.height + 2 * mapMeta.margin) * ratio) + 2);
  await mapTab.zoom([0, 0, right, bottom]);
}

// ==== 4. 정리 ====
await mapPage.evaluate(() => { const layer = document.getElementById('ym-map-copy'); if (layer) { layer.close(); layer.remove(); } });
await mapPage.setViewportSize(null);
await mapTab.close();
