import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { connectStore, migrateSqlite, migrateIfPresent } from './db.js';
import { templatePdf } from './templates.js';
import { loadSamples, renderPng } from './render.js';

const [command,...args]=process.argv.slice(2);
let store;
try {
  const {values}=parseArgs({args,options:{
    output:{type:'string'},sheet:{type:'string'},'profile-id':{type:'string'},text:{type:'string'},
    seed:{type:'string',default:'0'},'x-height':{type:'string',default:'32'},overlap:{type:'string',default:'1'},
    'word-spacing':{type:'string',default:'0.6'},source:{type:'string'},
    apply:{type:'boolean',default:false}
  }});
  if(command==='migrate-sqlite') {
    store=await connectStore();
    const report=values.source?await migrateSqlite(store,values.source):await migrateIfPresent(store);
    console.log(report?JSON.stringify(report,null,2):'SQLite data was already imported.');
  } else if(command==='repair-templates') {
    const {repairTemplates}=await import('./repair.js');
    store=await connectStore();
    await migrateIfPresent(store);
    const result=await repairTemplates(store,{apply:values.apply,profileId:values['profile-id']?Number(values['profile-id']):undefined});
    if(result.skipped) process.exitCode=1;
  } else if(command==='template'||command==='render') {
    if(!values.output) throw Error('--output is required');
    let bytes;
    if(command==='template') bytes=await templatePdf(values.sheet);
    else {
      if(!values.text||!Number(values['profile-id'])) throw Error('--profile-id and --text are required');
      if(!/^[a-z]+(?: +[a-z]+)*$/.test(values.text)) throw Error('Use lowercase a-z and spaces only.');
      store=await connectStore();
      await migrateIfPresent(store);
      const library=await loadSamples(store,Number(values['profile-id']),values.text);
      bytes=await renderPng(values.text,library,{seed:Number(values.seed),x_height:Number(values['x-height']),
        overlap:Number(values.overlap),word_spacing:Number(values['word-spacing']),wrap_width:null,clean_paste:false,line_gap:0});
    }
    const output=path.resolve(values.output);
    await mkdir(path.dirname(output),{recursive:true}); await writeFile(output,bytes); console.log(output);
  } else throw Error('Use template, render, migrate-sqlite, or repair-templates.');
} catch(e) { console.error('Error:',e.message); process.exitCode=1; }
finally { await store?.close(); }
