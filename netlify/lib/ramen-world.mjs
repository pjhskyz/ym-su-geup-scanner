import {checked,releaseKey} from '../../ramen/release-format.mjs';
import {crossOrigin,json} from './identity.mjs';
const prefix='ramen-world/v1/';
// The caller has already verified the scanner membership and selected the production/preview store.
// One independent document per publication. A correction can replace only its own version.
export async function ramenWorld(req,store,admin) {
  if(req.method==='GET'){
    const {blobs}=await store.list({prefix});
    const records=[];
    for(let i=0;i<blobs.length;i+=8){
      const batch=await Promise.all(blobs.slice(i,i+8).map(b=>store.getWithMetadata(b.key,{type:'json'})));
      for(const b of batch)if(b?.data)records.push(admin?{...b.data,version:b.etag}:b.data);
    }
    return json({records,can_edit:admin});
  }
  if(req.method!=='POST')return json({error:'지원하지 않는 요청입니다.'},405);
  if(!admin||crossOrigin(req))return json({error:'스캐너 관리자만 이 화면에서 저장할 수 있습니다.'},403);
  const text=await req.text();
  if(text.length>2400)return json({error:'세계 합계 한 건만 입력해 주세요.'},413);
  let payload,row;
  try{
    payload=JSON.parse(text);
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
    row=checked(payload.record,today);
  }catch(err){return json({error:err instanceof SyntaxError?'입력 형식이 올바르지 않습니다.':err.message},400);}
  const key=prefix+releaseKey(row), prev=await store.getWithMetadata(key,{type:'json'});
  if(prev?.data && JSON.stringify(prev.data)===JSON.stringify(row))return json({ok:true,unchanged:true});
  if((payload.version??null)!==(prev?.etag??null))return json({error:'같은 발표분이 변경됐습니다. 새로 확인한 후 다시 저장해 주세요.'},409);
  const done=await store.setJSON(key,row,prev?{onlyIfMatch:prev.etag}:{onlyIfNew:true});
  return done?.modified===false?json({error:'동시에 변경된 발표분입니다. 다시 확인해 주세요.'},409):json({ok:true});
}
