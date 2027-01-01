export const sources={trass:'한국무역통계진흥원 TRASS',customs:'관세청 수출입무역통계',kati:'aT KATI'};
const spans=['1-10','1-20','full'];
export function closeDate(month,period) {
  if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||!spans.includes(period)) return '';
  const last=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).getUTCDate();
  return month+'-'+(period==='1-10'?10:period==='1-20'?20:last);
}
export const releaseKey=r=>[r.month,r.period,r.status].join('_');
export function checked(r,today) {
  const asOf=closeDate(r?.month,r?.period);
  if(!asOf || !['provisional','final'].includes(r.status) || (r.status==='final' && r.period!=='full')) throw Error('집계월·구간 또는 확정 여부를 확인해 주세요.');
  const d=r.releaseDate;
  if(typeof d!=='string'||!/^20\d\d-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d||d<asOf||d>today) throw Error('공표일은 실제 달력 날짜이며 집계 마감일부터 오늘까지여야 합니다.');
  if(!Object.hasOwn(sources,r.source))throw Error('공식 출처를 선택해 주세요.');
  if(!Number.isSafeInteger(r.usd)||r.usd<0)throw Error('전체 수출액을 달러 단위 정수로 입력해 주세요.');
  if(r.krw!=null&&(!Number.isSafeInteger(r.krw)||r.krw<0))throw Error('원화는 원 단위 정수로 입력해 주세요.');
  if(r.kg!=null&&(!Number.isFinite(r.kg)||r.kg<0||!Number.isSafeInteger(Math.round(r.kg*100))||Math.abs(r.kg*100-Math.round(r.kg*100))>0.0001))throw Error('순중량은 kg 단위, 소수 둘째 자리까지 입력해 주세요.');
  return {month:r.month,period:r.period,status:r.status,releaseDate:d,asOf,usd:r.usd,krw:r.krw??null,kg:r.kg??null,source:r.source};
}
export const asSeries=r=>({m:r.month.replace('-','.'),period:r.period,status:r.status,releaseDate:r.releaseDate,asOf:r.asOf,total:r.usd/1e6,kg:r.kg,krw:r.krw,source:sources[r.source]});
