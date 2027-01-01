import test from 'node:test';
import assert from 'node:assert/strict';
import {ramenWorld} from '../netlify/lib/ramen-world.mjs';
import {checked,asSeries} from './release-format.mjs';
import {buildRamen} from './series.mjs';
const origin='https://scanner.example';
const req=(method='GET',body,site=origin)=>new Request(origin+'/.netlify/functions/trade-prelim?view=ramen',{method,headers:{Origin:site},...(method==='POST'?{body:JSON.stringify(body)}:{})});
const sample={month:'2024-11',period:'full',status:'provisional',releaseDate:'2024-12-01',usd:1000,kg:123.45,krw:1250000,source:'trass'};
function store(){
  const data=new Map();let writes=0;
  return {get writes(){return writes;},async list({prefix}){return {blobs:[...data.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))};},
    async getWithMetadata(key){return data.get(key);},
    async setJSON(key,value,opts){
      if(opts.onlyIfNew&&data.has(key)||opts.onlyIfMatch&&opts.onlyIfMatch!==data.get(key)?.etag)return {modified:false};
      data.set(key,{data:value,etag:String(++writes)});return {modified:true};
    }};
}
test('회원 실적: 관리자 쓰기·회원 읽기, 동일 입력과 정정, 다른 기간과 일반 수출입 데이터 보존',async()=>{
  const s=store(),post=(record,version,admin=true,site=origin)=>ramenWorld(req('POST',{record,version},site),s,admin);
  await s.setJSON('data',{codes:{sample:true}},{onlyIfNew:true});
  assert.equal((await post(sample,null,false)).status,403);
  assert.equal((await post(sample,null,true,'https://elsewhere.example')).status,403);
  assert.equal((await post(sample,null)).status,200);
  assert.deepEqual(await (await post(sample,null)).json(),{ok:true,unchanged:true});
  const member=await (await ramenWorld(req(),s,false)).json();
  assert.equal(member.can_edit,false);assert.equal(member.records.length,1);assert.equal(member.records[0].version,undefined);
  const data=await (await ramenWorld(req(),s,true)).json(),rev=data.records[0].version;
  assert.equal((await post({...sample,usd:1010},null)).status,409);
  assert.equal((await post({...sample,usd:1010},rev)).status,200);
  assert.equal((await post({...sample,status:'final',usd:1100,releaseDate:'2024-12-15'},null)).status,200);
  const published=await (await ramenWorld(req(),s,true)).json();
  assert.equal(published.records.length,2);
  assert.equal(buildRamen(null,null,{verified:[],memberRows:published.records.map(asSeries)}).monthly.find(x=>x.m==='2024.11').total,.0011);
  assert.deepEqual((await s.getWithMetadata('data')).data,{codes:{sample:true}});assert.equal(s.writes,4);
});
test('원화·중량 미제공은 null, 거짓 마감일·부분월 확정·미공표 실적은 거절한다',()=>{
  assert.equal(checked({...sample,krw:null,kg:null},'2024-12-01').kg,null);
  assert.equal(checked({...sample,usd:0},'2024-12-01').usd,0);
  for(const r of [{...sample,period:'1-20',status:'final'},{...sample,releaseDate:'2024-11-29'},{...sample,releaseDate:'2024-11-31'},{...sample,releaseDate:'2025-01-10'},{...sample,usd:null}])assert.throws(()=>checked(r,'2024-12-15'));
});
