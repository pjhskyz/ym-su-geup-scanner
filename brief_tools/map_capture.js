/* 모닝 브리핑 "미국 증시 맵" 캡처(브라우저용).
   Claude 앱의 브라우저로 FINVIZ 지도 화면(https://finviz.com/map.ashx?t=sec)을 열고, 화면 크기를 1600x1000으로 맞춘 뒤 실행한다.
   지도가 그려진 캔버스의 픽셀만 읽으므로 화면 위에 뜬 안내 창이나 메뉴는 그림에 들어가지 않는다.
   결과는 한 줄짜리 JSON 글이다. 길어서 브라우저 도구가 파일로 저장해 주며, 그 파일 경로를 brief_map.py attach 에 넘긴다.
   (pad 는 그림이 작을 때에도 결과가 대화에 쏟아지지 않고 파일로 저장되게 하는 채움이다.)
   인쇄한 글을 5만 자에서 자르는 browser_repl 도구에서는 쓰지 않는다. 그 도구에서는 map_capture_repl.js 를 쓴다. */
(() => {
  const WIDTH = 1600, QUALITY = 0.85;
  const fail = why => JSON.stringify({schema: 1, kind: 'finviz-map', error: why, url: location.href, title: document.title, text: document.body.innerText.slice(0, 160)});
  const source = document.querySelector('canvas.chart') || [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (!source || source.width < 600) return fail('no map canvas');
  const scale = Math.min(1, WIDTH / source.width);
  const out = document.createElement('canvas');
  out.width = Math.round(source.width * scale);
  out.height = Math.round(source.height * scale);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, out.width, out.height);
  let data;
  try { data = out.toDataURL('image/webp', QUALITY); } catch (error) { return fail('cannot read canvas'); }
  if (!data.startsWith('data:image/webp;base64,')) return fail('webp not supported');
  return JSON.stringify({schema: 1, kind: 'finviz-map', url: location.href, title: document.title, captured_at: new Date().toISOString().slice(0, 16) + 'Z',
    width: out.width, height: out.height, data, pad: 'A'.repeat(300000)});
})()
