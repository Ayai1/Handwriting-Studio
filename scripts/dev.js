import { fork, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const api=fork(path.join(root,'backend/src/server.js'),[],{cwd:root,stdio:['inherit','inherit','inherit','ipc']});
let ui, stopping=false;
api.on('message',m=>{
  if(m.type!=='ready'||stopping) return;
  ui=spawn(process.execPath,[path.join(root,'frontend/node_modules/vite/bin/vite.js'),'--host','127.0.0.1'],
    {cwd:path.join(root,'frontend'),stdio:'inherit',env:{...process.env,STUDIO_API_URL:'http://127.0.0.1:'+m.port}});
  ui.on('exit',code=>stop(code||0));
});
api.on('exit',code=>stop(code||0));
function stop(code=0) {
  if(stopping) return;
  stopping=true; process.exitCode=code;
  ui?.kill();
  if(api.connected) api.send('shutdown');
  const timeout=setTimeout(()=>api.kill(),8000); timeout.unref();
}
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>stop());
process.on('message',message=>{if(message==='shutdown') stop();});
