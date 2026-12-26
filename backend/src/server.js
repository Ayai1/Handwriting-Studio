import { connectStore, migrateIfPresent } from './db.js';
import { createApp } from './app.js';

let store, server, stopping;
try {
  store=await connectStore();
  const imported=await migrateIfPresent(store);
  if (imported) console.log('Imported existing SQLite data into MongoDB:',JSON.stringify(imported));
  const port=Number(process.env.PORT||8000);
  server=createApp(store).listen(port,'127.0.0.1',()=>{
    const actual=server.address().port;
    console.log('Handwriting Studio API listening on http://127.0.0.1:'+actual);
    if(process.connected) process.send({type:'ready',port:actual});
  });
  server.on('error',e=>{
    console.error('Could not listen for requests:',e);
    stop().finally(()=>process.exit(1));
  });
} catch (e) {
  console.error('Could not start Handwriting Studio:',e);
  await store?.close();
  process.exitCode=1;
  if(process.connected) process.disconnect();
}
function stop() {
  stopping ||= (async()=>{
    if(server?.listening) await new Promise(resolve=>server.close(resolve));
    await store?.close();
  })();
  return stopping;
}
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>stop().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);}));
process.on('message',message=>{
  if(message==='shutdown') stop().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);});
});
