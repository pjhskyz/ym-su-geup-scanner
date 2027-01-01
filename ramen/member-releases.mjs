import {sources,releaseKey,closeDate,checked} from './release-format.mjs';
const endpoint='/.netlify/functions/trade-prelim?view=ramen';
async function request(options={}) {
  const token=window.YMAuth?.token?.();
  const res=await fetch(endpoint,{...options,cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000),
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(options.method?{'Content-Type':'application/json'}:{})}});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Error(data?.error||'회원 실적을 불러오지 못했습니다.');
  return data;
}
export async function loadMemberWorld(){
  try{const d=await request();if(!Array.isArray(d.records))throw Error();return d;}
  catch{return {records:[],can_edit:false,warning:'라면 회원 실적 확인 지연'};}
}
const today=()=>new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
export function editorHTML(){
  return '<details class="rm-editor"><summary>라면 전체 실적 입력 · 관리자</summary><form>'+
    '<p>HS 1902301010 · 한국 수출 · 전 세계 합계 한 건을 저장합니다. 저장한 값은 승인된 스캐너 회원에게만 표시됩니다.</p>'+
    '<div class="rm-fields"><label>집계월<input name="month" type="month" required></label>'+
    '<label>집계기간<select name="period"><option value="1-10">1~10일</option><option value="1-20">1~20일</option><option value="full">월 전체</option></select></label>'+
    '<label>구분<select name="status"><option value="provisional">잠정치</option><option value="final">확정치</option></select></label>'+
    '<label>공표일<input type="date" name="releaseDate" required></label>'+
    '<label>공식 출처<select name="source">'+Object.entries(sources).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
    '<label>수출액 (달러)<input name="usd" type="number" step="1" min="0" required></label>'+
    '<label>수출액 (원, 선택)<input name="krw" type="number" step="1" min="0"></label>'+
    '<label>순중량 (kg, 선택)<input name="kg" type="number" step=".01" min="0"></label></div>'+
    '<p>원화·중량 미제공 시 빈칸으로 둡니다. 기존 발표분을 선택하면 저장된 값이 표시됩니다.</p>'+
    '<button class="btn" type="submit">검증된 전체 실적 저장</button> <output role="status"></output></form></details>';
}
export function bindEditor(host,state,afterSave){
  const form=host.querySelector('.rm-editor form');if(!form)return;
  const f=form.elements,out=form.querySelector('output'),btn=form.querySelector('button');
  const current=today(),day=Number(current.slice(-2)),date=new Date(current+'T00:00:00Z');
  if(day<=10||day===15)date.setUTCDate(0);
  f.month.value=date.toISOString().slice(0,7);f.releaseDate.value=current;f.releaseDate.max=current;
  f.period.value=day<=10||day===15?'full':day<=20?'1-10':'1-20';
  f.status.value=day===15?'final':'provisional';
  const period=()=>({month:f.month.value,period:f.period.value,status:f.status.value});
  const currentRecord=()=>state.records.find(r=>releaseKey(r)===releaseKey(period()));
  function fill(){
    const prev=currentRecord();
    for(const k of ['usd','krw','kg'])f[k].value=prev?.[k]??'';
    f.releaseDate.value=prev?.releaseDate??current;f.source.value=prev?.source??'trass';
    out.textContent=(prev?'저장된 발표분 · ':'새 발표분 · ')+(closeDate(f.month.value,f.period.value)||'집계월 선택')+' 마감';
  }
  fill();
  form.addEventListener('change',e=>{if(['month','period','status'].includes(e.target.name))fill();});
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(btn.disabled)return;btn.disabled=true;
    try{
      const record=checked({...period(),releaseDate:f.releaseDate.value,source:f.source.value,
        usd:f.usd.valueAsNumber,kg:f.kg.value===''?null:f.kg.valueAsNumber,krw:f.krw.value===''?null:f.krw.valueAsNumber},today());
      const reply=await request({method:'POST',body:JSON.stringify({record,version:currentRecord()?.version??null})});
      out.textContent=reply.unchanged?'이미 동일한 발표분입니다.':'저장했습니다.';
      if(afterSave)await afterSave(out.textContent);
    }catch(err){out.textContent=err.message||'저장하지 못했습니다.';}
    finally{btn.disabled=false;}
  });
}
