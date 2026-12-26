import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const temp=await mkdtemp(path.join(os.tmpdir(),'handwriting-studio-test-'));
process.env.HANDWRITING_STORAGE_DIR=temp;
delete process.env.MONGODB_URI;
let store, server, base, profile;
async function request(url, options={}) {
  const r=await fetch(base+url,options);
  const body=r.headers.get('content-type')?.includes('application/json')?await r.json():await r.arrayBuffer();
  return {status:r.status,body};
}
const json=body=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
before(async()=>{
  const {connectStore}=await import('../src/db.js');
  const {createApp}=await import('../src/app.js');
  store=await connectStore();
  server=createApp(store).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  base='http://127.0.0.1:'+server.address().port;
});
after(async()=>{
  if(server) await new Promise(resolve=>server.close(resolve));
  await store?.close();
  await rm(temp,{recursive:true,force:true});
});
test('profiles and character lifecycle',async()=>{
  let r=await request('/api/profiles',json({name:'Test',description:'Ink'}));
  assert.equal(r.status,201); profile=r.body.id;
  assert.equal(r.body.character_total,94);
  const svg=Buffer.from('<svg width="140" height="120"><rect width="140" height="120" fill="white"/><path d="M40 90 Q50 15 75 35 Q90 50 80 90" stroke="black" stroke-width="8" fill="none"/></svg>');
  const image=await sharp(svg).png().toBuffer();
  const form=new FormData(); form.append('character','a'); form.append('file',new Blob([image],{type:'image/png'}),'ink.png');
  r=await request('/api/profiles/'+profile+'/characters',{method:'POST',body:form});
  assert.equal(r.status,201,JSON.stringify(r.body));
  assert.equal(r.body.usable,true);
  const sample=r.body.id;
  r=await request('/api/profiles/'+profile+'/characters/progress');
  assert.equal(r.body.completed,1);
  r=await request('/api/profiles/'+profile+'/characters/'+sample+'/processed');
  assert.equal(r.status,200); assert.ok(r.body.byteLength>0);
  r=await request('/api/render-draft',json({profile_id:profile,text:'a a',x_height:32}));
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(Buffer.from(r.body).subarray(1,4).toString(),'PNG');
  r=await request('/api/documents',json({profile_id:profile,text:'a a',title:'Test PDF'}));
  assert.equal(r.status,201,JSON.stringify(r.body)); assert.equal(r.body.page_count,1);
  r=await request('/api/documents/'+r.body.id+'/pdf');
  assert.equal(Buffer.from(r.body).subarray(0,4).toString(),'%PDF');
  r=await request('/api/documents');
  assert.equal(r.body[0].title,'Test PDF');
  r=await request('/api/profiles/'+profile+'/characters/'+sample,{method:'PATCH',
    headers:{'content-type':'application/json'},body:JSON.stringify({usable:false})});
  assert.equal(r.body.usable,false);
  r=await request('/api/profiles/'+profile+'/characters/'+sample,{method:'DELETE'});
  assert.equal(r.status,204);
});
test('page processing and segmentation',async()=>{
  const image=await sharp(Buffer.from('<svg width="160" height="100"><rect width="160" height="100" fill="white"/><rect x="20" y="20" width="12" height="50" fill="black"/></svg>')).png().toBuffer();
  const form=new FormData();form.append('files',new Blob([image],{type:'image/png'}),'page.png');
  let r=await request('/api/profiles/'+profile+'/samples',{method:'POST',body:form});
  assert.equal(r.status,201,JSON.stringify(r.body));const sample=r.body[0].id;
  r=await request('/api/profiles/'+profile+'/samples/'+sample+'/preprocessing');
  assert.equal(r.body.status,'ready');
  r=await request('/api/profiles/'+profile+'/samples/'+sample+'/segmentation',{method:'PUT',
    headers:{'content-type':'application/json'},body:JSON.stringify({boxes:[{left:1,top:1,right:10,bottom:10}]})});
  assert.equal(r.status,200);assert.equal(r.body.boxes.length,1);
});
test('page preprocessing corrects a consistent modest skew',async()=>{
  const {raw,preprocess}=await import('../src/images.js');
  const paths=[80,160,240,320].map(y=>'<path d="M30 '+y+' L570 '+(y+28)+'" stroke="black" stroke-width="3"/>').join('');
  const image=await sharp(Buffer.from('<svg width="600" height="400"><rect width="600" height="400" fill="white"/>'+paths+'</svg>')).png().toBuffer();
  const result=await preprocess(await raw(image));
  assert.ok(Math.abs(result.rotation_degrees)>2 && Math.abs(result.rotation_degrees)<4);
});
test('template PDF and missing sample errors',async()=>{
  let r=await request('/api/templates/handwriting.pdf?sheet=letters-words');
  assert.equal(r.status,200);assert.equal(Buffer.from(r.body).subarray(0,4).toString(),'%PDF');
  r=await request('/api/render-draft',json({profile_id:profile,text:'missing'}));
  assert.equal(r.status,422);assert.match(r.body.detail,/Missing usable samples/);
});
test('printed sheet marker detection and cell extraction',async()=>{
  const {cells,importSheet}=await import('../src/templates.js');
  const {raw}=await import('../src/images.js');
  const W=595.2756,H=841.8898;
  const markers=[[18,18],[W-18,18],[W-18,H-18],[18,H-18]];
  let shapes='<rect width="100%" height="100%" fill="white"/>';
  for(const [i,[x,y]] of markers.entries()) {
    shapes+='<rect x="'+(x-7)+'" y="'+(y-7)+'" width="14" height="14" fill="black"/>';
    if(!i) shapes+='<rect x="'+(x-4.5)+'" y="'+(y-4.5)+'" width="9" height="9" fill="white"/><rect x="'+(x-2)+'" y="'+(y-2)+'" width="4" height="4" fill="black"/>';
  }
  for(const x of [492,516]) shapes+='<rect x="'+(x-3)+'" y="39" width="6" height="6" fill="black"/>';
  for(const c of cells('letters-words')) for(const y of [c.ascender,c.xHeight,c.baseline])
    shapes+='<path d="M'+c.capture[0]+' '+y+'H'+c.capture[2]+'" stroke="#b3d9eb" stroke-width=".45"/>';
  const c=cells('letters-words')[0];
  shapes+='<path d="M'+(c.left+30)+' '+(c.top+22)+'q-8 12 2 8l5 -8 -2 10" fill="none" stroke="black" stroke-width="2"/>';
  const image=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1488" height="2105" viewBox="0 0 '+W+' '+H+'">'+shapes+'</svg>')).png().toBuffer();
  const result=await importSheet(await raw(image));
  assert.equal(result.sheet,'letters-words');
  assert.ok(result.imported.some(x=>x.value==='a'));
});
test('SQLite import preserves IDs and is repeatable',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {migrateSqlite}=await import('../src/db.js');
  const source=path.join(temp,'legacy.sqlite3'), db=new DatabaseSync(source);
  db.exec("CREATE TABLE handwriting_profiles (id INTEGER PRIMARY KEY, name TEXT, description TEXT, created_at TEXT); INSERT INTO handwriting_profiles VALUES (42,'Legacy','','2020-01-01');");
  db.close();
  const first=await migrateSqlite(store,source), second=await migrateSqlite(store,source);
  assert.equal(first.handwriting_profiles.inserted,1);assert.equal(second.handwriting_profiles.inserted,0);
  assert.equal((await store.col('handwriting_profiles').findOne({_id:42})).name,'Legacy');
  assert.equal((await store.insert('handwriting_profiles',{name:'Next',description:''}))._id,43);
});
test('managed MongoDB retains data after restart',async()=>{
  await store.col('handwriting_profiles').updateOne({_id:99},{$set:{name:'Persistent'}},{upsert:true});
  await store.close();
  const {connectStore}=await import('../src/db.js');
  store=await connectStore();
  assert.equal((await store.col('handwriting_profiles').findOne({_id:99})).name,'Persistent');
});
