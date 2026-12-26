import express from 'express';
import multer from 'multer';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { asset, expose, projectRoot } from './db.js';
import { categories, words, category } from './catalog.js';
import { validateUpload, cropRaw, extractCharacter, metrics, preprocess } from './images.js';
import { templatePdf, importSheet } from './templates.js';
import { loadSamples, edgeWarnings, renderPng, renderPdf } from './render.js';
import { StudioError } from './error.js';
import sharp from 'sharp';

const route = fn => (req,res,next) => Promise.resolve().then(()=>fn(req,res)).catch(next);
const id = value => {
  const n=Number(value);
  if (!Number.isSafeInteger(n)||n<1) throw StudioError.missing('Record not found');
  return n;
};
const now = () => new Date().toISOString();
const cropOf = d => ({left:d.crop_left,top:d.crop_top,right:d.crop_right,bottom:d.crop_bottom});
const cropFields = c => ({crop_left:c.left,crop_top:c.top,crop_right:c.right,crop_bottom:c.bottom});
function parseCrop(value, image) {
  if (!value) return {left:0,top:0,right:image.width,bottom:image.height};
  try { return typeof value==='string'?JSON.parse(value):value; }
  catch { throw StudioError.invalid('Crop must contain integer left, top, right and bottom coordinates'); }
}
function characterView(doc) {
  const d=expose(doc);
  return { id:d.id,profile_id:d.profile_id,character_value:d.character_value,category:d.category,variation_id:d.variation_id,
    original_path:d.original_path,processed_path:d.processed_path??null,original_name:d.original_name,
    image_width:d.image_width,image_height:d.image_height,crop:cropOf(d),usable:!!d.usable,
    warnings:JSON.parse(d.warnings_json||'[]'),created_at:d.created_at };
}
function sampleView(d, p) {
  const {image_path,...rest}=expose(d);
  return {...rest,preprocessing_status:p?.processed_path?'ready':p?'failed':'pending',
    quality_warnings:JSON.parse(p?.warnings_json||'[]')};
}
export function createApp(store) {
  const app=express(), col=store.col;
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:20}});
  app.use(express.json({limit:'2mb'}));
  const profileId=req=>id(req.params.profile);
  async function profile(n) {
    const p=await col('handwriting_profiles').findOne({_id:n});
    if (!p) throw StudioError.missing('Profile not found');
    return p;
  }
  async function record(table,p,n) {
    const d=await col(table).findOne({_id:n,profile_id:p});
    if (!d) throw StudioError.missing(table==='character_samples'?'Character sample not found':'Sample not found');
    return d;
  }
  async function profileView(p) {
    const filter={profile_id:p._id};
    const [sample_count,character_sample_count,values]=await Promise.all([
      col('handwriting_samples').countDocuments(filter),col('character_samples').countDocuments(filter),
      col('character_samples').distinct('character_value',{...filter,usable:{$in:[true,1]},category:{$ne:'words'}})
    ]);
    return {...expose(p),sample_count,character_sample_count,character_count:values.length,character_total:94};
  }
  async function metric(sampleId, m, source='estimated') {
    if (m) await col('sample_metrics').replaceOne({_id:sampleId},{_id:sampleId,...m,source},{upsert:true});
    else await col('sample_metrics').deleteOne({_id:sampleId});
  }
  async function characterAsset(p,variation,file,crop) {
    const meta=await validateUpload(file), image=meta.oriented;
    const bounds=parseCrop(crop,image), cropped=cropRaw(image,bounds), result=await extractCharacter(cropped);
    const prefix='characters/'+p+'/'+variation+'/';
    const original=await store.save(prefix+crypto.randomUUID().replaceAll('-','')+meta.suffix,meta.data);
    const processed=await store.save(prefix+crypto.randomUUID().replaceAll('-','')+'.png',result.bytes);
    return {meta,image,bounds,result,original,processed};
  }
  async function sendAsset(res,relative,type) {
    if (!relative) throw StudioError.missing('Image file not found');
    try { await readFile(asset(relative)); } catch { throw StudioError.missing('Image file not found'); }
    if (type) res.type(type);
    res.sendFile(asset(relative));
  }
  app.get('/api/health',route((req,res)=>res.json({status:'ok'})));
  app.get('/api/profiles',route(async(req,res)=>{
    const docs=await col('handwriting_profiles').find().sort({_id:-1}).toArray();
    res.json(await Promise.all(docs.map(profileView)));
  }));
  app.post('/api/profiles',route(async(req,res)=>{
    const name=typeof req.body?.name==='string'?req.body.name.trim():'', description=req.body?.description??'';
    if (!name||name.length>100||typeof description!=='string'||description.length>500) throw StudioError.invalid('Provide a name up to 100 characters and a description up to 500 characters.');
    res.status(201).json(await profileView(await store.insert('handwriting_profiles',{name,description})));
  }));
  app.get('/api/profiles/:profile',route(async(req,res)=>res.json(await profileView(await profile(profileId(req))))));

  const chars='/api/profiles/:profile/characters';
  app.get(chars+'/progress',route(async(req,res)=>{
    const p=profileId(req); await profile(p);
    const docs=await col('character_samples').find({profile_id:p}).toArray(), counts=new Map();
    for (const d of docs) { const c=counts.get(d.character_value)||{sample_count:0,usable_count:0}; c.sample_count++; if(d.usable) c.usable_count++; counts.set(d.character_value,c); }
    const item=value=>({value,...(counts.get(value)||{sample_count:0,usable_count:0})});
    const groups=categories.map(c=>{const characters=[...c.values].map(item);return {id:c.id,label:c.label,characters,
      completed:characters.filter(x=>x.usable_count).length,total:characters.length};});
    res.json({completed:groups.reduce((n,c)=>n+c.completed,0),total:94,categories:groups,words:words.map(item)});
  }));
  app.get(chars,route(async(req,res)=>{
    const p=profileId(req); category(req.query.character); await profile(p);
    const docs=await col('character_samples').find({profile_id:p,character_value:req.query.character}).sort({_id:-1}).toArray();
    res.json(docs.map(characterView));
  }));
  app.post(chars,upload.single('file'),route(async(req,res)=>{
    const p=profileId(req), value=req.body.character, cat=category(value); await profile(p);
    const variation=crypto.randomUUID().replaceAll('-',''), a=await characterAsset(p,variation,req.file,req.body.crop);
    const d=await store.insert('character_samples',{profile_id:p,character_value:value,category:cat,variation_id:variation,
      template_import_id:null,original_path:a.original,processed_path:a.processed,original_name:a.meta.original_name,
      media_type:a.meta.media_type,image_width:a.image.width,image_height:a.image.height,...cropFields(a.bounds),
      has_foreground:a.result.foreground,usable:a.result.foreground,warnings_json:JSON.stringify(a.result.warnings)});
    await metric(d._id,a.result.foreground?metrics(a.result.image,value):null);
    res.status(201).json(characterView(d));
  }));
  app.put(chars+'/:sample',upload.single('file'),route(async(req,res)=>{
    const p=profileId(req), n=id(req.params.sample), old=await record('character_samples',p,n);
    const a=await characterAsset(p,old.variation_id,req.file,req.body.crop);
    if (!a.result.foreground) { await store.remove(a.original,a.processed); throw StudioError.invalid('Replacement processing failed or found no usable foreground. The old sample was kept.'); }
    const fields={original_path:a.original,processed_path:a.processed,template_import_id:null,original_name:a.meta.original_name,
      media_type:a.meta.media_type,image_width:a.image.width,image_height:a.image.height,...cropFields(a.bounds),
      has_foreground:true,usable:true,warnings_json:JSON.stringify(a.result.warnings)};
    await col('character_samples').updateOne({_id:n},{$set:fields});
    await metric(n,metrics(a.result.image,old.character_value));
    await store.remove(old.original_path,old.processed_path);
    res.json(characterView({...old,...fields}));
  }));
  app.patch(chars+'/:sample',route(async(req,res)=>{
    const p=profileId(req), n=id(req.params.sample), old=await record('character_samples',p,n);
    let fields={}, foreground=!!old.has_foreground;
    if (req.body.crop) {
      const image=await (await import('./images.js')).raw(await readFile(asset(old.original_path)));
      const bounds=parseCrop(req.body.crop,image), result=await extractCharacter(cropRaw(image,bounds));
      const processed=await store.save('characters/'+p+'/'+old.variation_id+'/'+crypto.randomUUID()+'.png',result.bytes);
      foreground=result.foreground;
      fields={processed_path:processed,...cropFields(bounds),has_foreground:foreground,warnings_json:JSON.stringify(result.warnings)};
      await metric(n,foreground?metrics(result.image,old.character_value):null);
    }
    if (req.body.usable && !foreground) {
      if(fields.processed_path) await store.remove(fields.processed_path);
      throw StudioError.invalid('A usable sample needs detected foreground');
    }
    fields.usable=req.body.usable??(req.body.crop?foreground:!!old.usable);
    await col('character_samples').updateOne({_id:n},{$set:fields});
    if(fields.processed_path) await store.remove(old.processed_path);
    res.json(characterView({...old,...fields}));
  }));
  for (const kind of ['original','processed']) app.get(chars+'/:sample/'+kind,route(async(req,res)=>{
    const d=await record('character_samples',profileId(req),id(req.params.sample));
    await sendAsset(res,d[kind+'_path'],kind==='processed'?'image/png':d.media_type);
  }));
  app.delete(chars+'/:sample',route(async(req,res)=>{
    const n=id(req.params.sample), d=await record('character_samples',profileId(req),n);
    await col('character_samples').deleteOne({_id:n}); await metric(n,null);
    await store.remove(d.original_path,d.processed_path); res.sendStatus(204);
  }));

  app.get('/api/templates/handwriting.pdf',route(async(req,res)=>{
    const bytes=await templatePdf(req.query.sheet);
    res.type('application/pdf').set('Content-Disposition','attachment; filename="handwriting-template.pdf"').send(bytes);
  }));
  app.post('/api/profiles/:profile/template-import',upload.single('file'),route(async(req,res)=>{
    const p=profileId(req); await profile(p);
    const meta=await validateUpload(req.file), result=await importSheet(meta.oriented);
    const original=await store.save('imports/'+p+'/'+crypto.randomUUID()+meta.suffix,meta.data);
    const imp=await store.insert('template_imports',{profile_id:p,original_path:original}), imported=[];
    for (const cell of result.imported) {
      const variation=crypto.randomUUID().replaceAll('-',''), prefix='characters/'+p+'/'+variation+'/';
      const original_path=await store.save(prefix+crypto.randomUUID()+'.png',cell.original);
      const processed_path=await store.save(prefix+crypto.randomUUID()+'.png',cell.processed);
      const d=await store.insert('character_samples',{profile_id:p,character_value:cell.value,category:category(cell.value),
        variation_id:variation,template_import_id:imp._id,original_path,processed_path,original_name:'template-'+cell.value+'.png',
        media_type:'image/png',image_width:cell.width,image_height:cell.height,crop_left:0,crop_top:0,
        crop_right:cell.width,crop_bottom:cell.height,has_foreground:true,usable:true,warnings_json:'[]'});
      await metric(d._id,{baseline_y:cell.baseline_y,x_height_y:cell.x_height_y},'template');
      imported.push({value:cell.value,sample_id:d._id});
    }
    res.status(201).json({import_id:imp._id,sheet:result.sheet,imported,skipped:result.skipped});
  }));
  app.get('/api/profiles/:profile/template-imports/:import/original',route(async(req,res)=>{
    const d=await record('template_imports',profileId(req),id(req.params.import)); await sendAsset(res,d.original_path);
  }));

  const samples='/api/profiles/:profile/samples';
  async function savePage(p,meta) {
    const image_path=await store.save('samples/'+p+'/'+crypto.randomUUID()+meta.suffix,meta.data);
    const d=await store.insert('handwriting_samples',{profile_id:p,original_name:meta.original_name,image_path,
      media_type:meta.media_type,size_bytes:meta.size_bytes,width:meta.width,height:meta.height});
    return processPage(d,meta.oriented);
  }
  async function processPage(d, image) {
    const result=await preprocess(image);
    const processed_path=await store.save(d.image_path.replace(/\.[^.]+$/,'.processed.png'),result.bytes);
    const p={_id:d._id,processed_path,width:result.image.width,height:result.image.height,rotation_degrees:result.rotation_degrees,
      confidence:result.confidence,warnings_json:JSON.stringify(result.warnings),boxes_json:JSON.stringify(result.boxes)};
    await col('sample_preprocessing').replaceOne({_id:d._id},p,{upsert:true});
    return sampleView(d,p);
  }
  app.get(samples,route(async(req,res)=>{
    const p=profileId(req); await profile(p);
    const docs=await col('handwriting_samples').find({profile_id:p}).sort({_id:-1}).toArray();
    res.json(await Promise.all(docs.map(async d=>sampleView(d,await col('sample_preprocessing').findOne({_id:d._id})))));
  }));
  app.post(samples,upload.array('files',20),route(async(req,res)=>{
    const p=profileId(req); await profile(p);
    if (!req.files?.length) throw StudioError.invalid('Choose at least one image');
    const valid=await Promise.all(req.files.map(validateUpload)), result=[];
    for (const meta of valid) result.push(await savePage(p,meta));
    res.status(201).json(result);
  }));
  app.get(samples+'/:sample/image',route(async(req,res)=>{
    const d=await record('handwriting_samples',profileId(req),id(req.params.sample)); await sendAsset(res,d.image_path,d.media_type);
  }));
  async function preprocessingView(p,n,run=false) {
    const d=await record('handwriting_samples',p,n);
    let result=await col('sample_preprocessing').findOne({_id:n});
    if (run&&!result?.processed_path) {
      const {raw}=await import('./images.js'); await processPage(d,await raw(await readFile(asset(d.image_path))));
      result=await col('sample_preprocessing').findOne({_id:n});
    }
    if (!result) return {status:'pending',width:null,height:null,rotation_degrees:0,confidence:null,warnings:[],boxes:[]};
    return {status:result.processed_path?'ready':'failed',width:result.width,height:result.height,rotation_degrees:result.rotation_degrees||0,
      confidence:result.confidence,warnings:JSON.parse(result.warnings_json||'[]'),boxes:JSON.parse(result.boxes_json||'[]')};
  }
  app.get(samples+'/:sample/preprocessing',route(async(req,res)=>res.json(await preprocessingView(profileId(req),id(req.params.sample)))));
  app.post(samples+'/:sample/preprocessing',route(async(req,res)=>res.json(await preprocessingView(profileId(req),id(req.params.sample),true))));
  app.get(samples+'/:sample/processed-image',route(async(req,res)=>{
    const n=id(req.params.sample); await record('handwriting_samples',profileId(req),n);
    const d=await col('sample_preprocessing').findOne({_id:n}); await sendAsset(res,d?.processed_path,'image/png');
  }));
  app.put(samples+'/:sample/segmentation',route(async(req,res)=>{
    const p=profileId(req),n=id(req.params.sample), current=await preprocessingView(p,n), boxes=req.body.boxes;
    if(current.status!=='ready') throw new StudioError(409,'Process the image before editing segmentation');
    if(!Array.isArray(boxes)||boxes.length>2000||!boxes.every(b=>[b.left,b.top,b.right,b.bottom].every(Number.isInteger)&&
      b.left>=0&&b.top>=0&&b.left<b.right&&b.top<b.bottom&&b.right<=current.width&&b.bottom<=current.height))
      throw StudioError.invalid('Boxes must have positive dimensions within the processed image');
    await col('sample_preprocessing').updateOne({_id:n},{$set:{boxes_json:JSON.stringify(boxes),updated_at:now()}});
    res.json(await preprocessingView(p,n));
  }));
  app.delete(samples+'/:sample',route(async(req,res)=>{
    const n=id(req.params.sample),d=await record('handwriting_samples',profileId(req),n);
    const p=await col('sample_preprocessing').findOne({_id:n});
    await col('handwriting_samples').deleteOne({_id:n}); await col('sample_preprocessing').deleteOne({_id:n});
    await store.remove(d.image_path,p?.processed_path); res.sendStatus(204);
  }));
  app.get('/api/profiles/:profile/sample-edges',route(async(req,res)=>res.json({warnings:await edgeWarnings(store,profileId(req))})));
  app.post('/api/render-line',route(async(req,res)=>{
    const b=req.body;
    if(typeof b.text!=='string'||!(/^[a-z]+(?: +[a-z]+)*$/.test(b.text))) throw StudioError.invalid('Use lowercase a-z and spaces only, on one line.');
    const lib=await loadSamples(store,id(b.profile_id),b.text);
    res.type('png').set('Cache-Control','no-store').send(await renderPng(b.text,lib,{...b,wrap_width:null,line_gap:0,clean_paste:false}));
  }));
  app.post('/api/render-draft',route(async(req,res)=>{
    const b=req.body; if(typeof b.text!=='string') throw StudioError.invalid('Provide draft text.');
    const lib=await loadSamples(store,id(b.profile_id),b.text);
    res.type('png').set('Cache-Control','no-store').send(await renderPng(b.text,lib,b));
  }));
  app.get('/api/documents',route(async(req,res)=>res.json((await col('generated_documents').find().sort({_id:-1}).toArray()).map(expose))));
  app.post('/api/documents',route(async(req,res)=>{
    const b=req.body,p=id(b.profile_id);
    if(typeof b.text!=='string'||b.text.length>5000) throw StudioError.invalid('Provide at most 5,000 characters of draft text.');
    const title=(b.title||'Handwriting draft').trim()||'Handwriting draft';
    if(title.length>150) throw StudioError.invalid('Title must be at most 150 characters.');
    const lib=await loadSamples(store,p,b.text), warnings=await edgeWarnings(store,p);
    const {bytes,pages}=await renderPdf(b.text,lib,{...b,title});
    const pdf_path=await store.save('documents/'+crypto.randomUUID()+'.pdf',bytes);
    const d=await store.insert('generated_documents',{profile_id:p,title,pdf_path});
    res.status(201).json({...expose(d),page_count:pages,sample_warnings:warnings});
  }));
  app.get('/api/documents/:document/pdf',route(async(req,res)=>{
    const d=await col('generated_documents').findOne({_id:id(req.params.document)});
    if(!d) throw StudioError.missing('Document not found');
    await sendAsset(res,d.pdf_path,'application/pdf');
  }));
  app.use(express.static(path.join(projectRoot,'frontend','dist')));
  app.use((err,req,res,next)=>{
    if(res.headersSent) return next(err);
    res.type('application/json');
    if(err instanceof multer.MulterError) return res.status(413).json({detail:err.code==='LIMIT_FILE_SIZE'?'Image exceeds the upload size limit':'Too many files'});
    if(err instanceof StudioError) return res.status(err.status).json({detail:err.message});
    if(err instanceof SyntaxError) return res.status(400).json({detail:'Invalid JSON'});
    console.error(err); res.status(500).json({detail:'The request could not be completed.'});
  });
  return app;
}
