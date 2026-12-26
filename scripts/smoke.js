import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../frontend/node_modules/vite/dist/node/index.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const temp=await mkdtemp(path.join(os.tmpdir(),'studio-smoke-'));
const api=fork(path.join(root,'backend/src/server.js'),[],{cwd:root,env:{...process.env,PORT:'0',
  HANDWRITING_STORAGE_DIR:temp,MONGODB_URI:''},stdio:['inherit','inherit','inherit','ipc']});
let vite;
try {
  const port=await new Promise((resolve,reject)=>{
    api.on('message',m=>{if(m.type==='ready')resolve(m.port);});
    api.once('exit',code=>reject(Error('API exited '+code)));
    const timer=setTimeout(()=>reject(Error('API startup timed out')),180000); timer.unref();
  });
  process.env.STUDIO_API_URL='http://127.0.0.1:'+port;
  process.env.STUDIO_UI_PORT='0';
  vite=await createServer({root:path.join(root,'frontend'),optimizeDeps:{noDiscovery:true,include:[]},
    server:{host:'127.0.0.1',port:0,strictPort:false}});
  await vite.listen();
  const uiPort=vite.httpServer.address().port;
  const response=await fetch('http://127.0.0.1:'+uiPort+'/api/health');
  const health=await response.json();
  if(!response.ok||health.status!=='ok') throw Error('API proxy failed');
  const page=await fetch('http://127.0.0.1:'+uiPort+'/');
  if(!page.ok||!(await page.text()).includes('root')) throw Error('Frontend failed');
  console.log('Frontend and API proxy passed.');
} finally {
  await vite?.close();
  if(api.connected) {
    const exit=new Promise(resolve=>api.once('exit',resolve));
    api.send('shutdown'); await exit;
  }
  await rm(temp,{recursive:true,force:true});
}
