import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { asset } from './db.js';
import { raw } from './images.js';
import { cleanTemplate, storedGuideGeometry } from './templates.js';

async function replaceFile(filename,bytes) {
  const temporary=filename+'.'+crypto.randomUUID()+'.tmp';
  try { await writeFile(temporary,bytes); await rename(temporary,filename); }
  finally { await rm(temporary,{force:true}); }
}
export async function repairTemplates(store,{apply=false,profileId}={}) {
  const selected=await store.col('sample_metrics').find({source:'template'}).toArray();
  let ready=0, skipped=0;
  for(const m of selected) {
    const d=await store.col('character_samples').findOne({_id:m._id,template_import_id:{$ne:null},processed_path:{$ne:null}});
    if(!d || (profileId && d.profile_id!==profileId) ||
      !(d.category==='symbols'||['with','for','or','on'].includes(d.character_value))) continue;
    try {
      const original=await raw(await readFile(asset(d.original_path)));
      const {baseline,xHeight,guides}=storedGuideGeometry(original.width,original.height);
      const result=await cleanTemplate(original,d.character_value,guides,baseline,xHeight);
      if(!result) throw Error('No clear ink found in the stored original');
      if(apply) {
        const filename=asset(d.processed_path), previous=await readFile(filename);
        await replaceFile(filename,result.bytes);
        try {
          await store.col('sample_metrics').updateOne({_id:d._id,source:'template'},
            {$set:{baseline_y:result.baseline_y,x_height_y:result.x_height_y}});
          await store.col('character_samples').updateOne({_id:d._id},{$set:{has_foreground:true,warnings_json:'[]'}});
        } catch(e) { await replaceFile(filename,previous); throw e; }
      }
      console.log((apply?'Replaced ':'Would replace ')+'sample '+d._id+' ('+d.character_value+')');
      ready++;
    } catch(e) { skipped++; console.log('Skipped sample '+d._id+': '+e.message); }
  }
  console.log((apply?'Applied':'Dry run')+': '+ready+' samples, '+skipped+' skipped.');
  return {ready,skipped};
}
