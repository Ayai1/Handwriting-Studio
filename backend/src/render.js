import sharp from 'sharp';
import PDFDocument from 'pdfkit';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { asset } from './db.js';
import { StudioError } from './error.js';
import { cv } from './images.js';

export const sampleValues = text => [...new Set([...text, ...(text.match(/[A-Za-z]+/g) || [])])];
export function random(seed) {
  const state=new Uint32Array(624); let index=624;
  let integer;
  if(typeof seed==='string') {
    const bytes=Buffer.from(seed,'utf8'), digest=createHash('sha512').update(bytes).digest();
    integer=BigInt('0x'+Buffer.concat([bytes,digest]).toString('hex'));
  } else integer=BigInt(Math.trunc(Number(seed)||0));
  if(integer<0n) integer=-integer;
  const key=[];
  do { key.push(Number(integer&0xffffffffn)); integer>>=32n; } while(integer>0n);
  const init=(value)=>{
    state[0]=value>>>0;
    for(let i=1;i<624;i++) state[i]=(Math.imul(1812433253,state[i-1]^(state[i-1]>>>30))+i)>>>0;
  };
  init(19650218);
  let i=1,j=0;
  for(let k=Math.max(624,key.length);k>0;k--) {
    state[i]=(state[i]^Math.imul(state[i-1]^(state[i-1]>>>30),1664525))+key[j]+j>>>0;
    i++; j++; if(i>=624) {state[0]=state[623];i=1;} if(j>=key.length) j=0;
  }
  for(let k=623;k>0;k--) {
    state[i]=(state[i]^Math.imul(state[i-1]^(state[i-1]>>>30),1566083941))-i>>>0;
    i++; if(i>=624) {state[0]=state[623];i=1;}
  }
  state[0]=0x80000000;
  const uint32=()=>{
    if(index>=624) {
      for(let k=0;k<624;k++) {
        const y=(state[k]&0x80000000)|(state[(k+1)%624]&0x7fffffff);
        state[k]=(state[(k+397)%624]^(y>>>1)^((y&1)?0x9908b0df:0))>>>0;
      }
      index=0;
    }
    let y=state[index++]; y^=y>>>11; y^=(y<<7)&0x9d2c5680; y^=(y<<15)&0xefc60000; y^=y>>>18;
    return y>>>0;
  };
  const next=()=>(((uint32()>>>5)*67108864+(uint32()>>>6))/9007199254740992);
  next.choice=values=>{
    if(!values.length) throw new RangeError('Cannot choose from an empty sample list.');
    const bits=Math.ceil(Math.log2(values.length));
    if(!bits) return values[0];
    let value; do { value=uint32()>>>(32-bits); } while(value>=values.length);
    return values[value];
  };
  return next;
}
export function cleanText(text, clean) {
  text = text.replaceAll('\r\n','\n').replaceAll('\r','\n').replaceAll('\t','    ');
  if (clean) text = text.replace(/\\[ \t]*$/gm,'').replaceAll('\\*','*').replaceAll('**','')
    .replace(/^[ \t]{0,3}#{1,6}(?:[ \t]+|(?=[A-Za-z])|$)(.*?)(?:[ \t]+#{1,6})?[ \t]*$/gm,'$1')
    .replace(/(?<![\w#])#{1,6}(?=[A-Za-z])/g,'').replace(/^\s*\\?[-*_]{3,}\s*$/gm,'');
  return text;
}
export async function loadSamples(store, profileId, text) {
  if (!await store.col('handwriting_profiles').findOne({ _id: profileId })) throw StudioError.invalid('Profile does not exist.');
  const values = sampleValues(text);
  const docs = await store.col('character_samples').find({ profile_id: profileId, usable: { $in: [true, 1] },
    character_value: { $in: values } }).sort({ _id: 1 }).toArray();
  const result = new Map();
  for (const doc of docs) {
    const metric = await store.col('sample_metrics').findOne({ _id: doc._id });
    if (!metric || !doc.processed_path || metric.baseline_y <= metric.x_height_y) continue;
    let bytes;
    try { bytes = await readFile(asset(doc.processed_path)); } catch { continue; }
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject:true });
    let inkTop=info.height, inkBottom=0, left=info.width,top=info.height,right=0,bottom=0;
    for(let y=0;y<info.height;y++) for(let x=0;x<info.width;x++) {
      const a=data[(y*info.width+x)*4+3];
      if(a) {left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);}
      if(a>=96) {inkTop=Math.min(inkTop,y);inkBottom=Math.max(inkBottom,y+1);}
    }
    const edges=[];
    const alpha=(x,y)=>data[(y*info.width+x)*4+3];
    for (const [name, hit] of [
      ['left', Array.from({length:info.height},(_,y)=>alpha(0,y)).some(v=>v>=64)],
      ['right', Array.from({length:info.height},(_,y)=>alpha(info.width-1,y)).some(v=>v>=64)],
      ['top', Array.from({length:info.width},(_,x)=>alpha(x,0)).some(v=>v>=64)],
      ['bottom', Array.from({length:info.width},(_,x)=>alpha(x,info.height-1)).some(v=>v>=64)]
    ]) if (hit) edges.push(name);
    const sample={ bytes, width:info.width, height:info.height, baseline:metric.baseline_y,
      xHeight:metric.x_height_y, id:doc._id, edges, inkTop, inkBottom,
      bounds:right>left?{left,top,width:right-left,height:bottom-top}:null };
    if (!result.has(doc.character_value)) result.set(doc.character_value,[]);
    result.get(doc.character_value).push(sample);
  }
  return result;
}
export async function edgeWarnings(store, profileId) {
  if (!await store.col('handwriting_profiles').findOne({ _id: profileId })) throw StudioError.missing('Profile not found');
  const docs=await store.col('character_samples').find({profile_id:profileId,processed_path:{$ne:null}}).sort({_id:1}).toArray();
  const result=[];
  for (const doc of docs) {
    let bytes; try { bytes=await readFile(asset(doc.processed_path)); } catch { continue; }
    const {data,info}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const a=(x,y)=>data[(y*info.width+x)*4+3], edges=[];
    if (Array.from({length:info.height},(_,y)=>a(0,y)).some(v=>v>=64)) edges.push('left');
    if (Array.from({length:info.height},(_,y)=>a(info.width-1,y)).some(v=>v>=64)) edges.push('right');
    if (Array.from({length:info.width},(_,x)=>a(x,0)).some(v=>v>=64)) edges.push('top');
    if (Array.from({length:info.width},(_,x)=>a(x,info.height-1)).some(v=>v>=64)) edges.push('bottom');
    if (edges.length) result.push({ character:doc.character_value,sample_id:doc._id,edges });
  }
  return result;
}
const defaults = { enabled:true, margin_jitter_mm:1.5, indent_drift_mm:.6, baseline_wave_mm:.5,
  slope_degrees:.4, line_spacing_fraction:.05, word_scale_fraction:.03, letter_scale_fraction:.015,
  rotation_degrees:1, word_spacing_fraction:.2 };
const variationLimits = { margin_jitter_mm:1.5, indent_drift_mm:1.5, baseline_wave_mm:.5,
  slope_degrees:.4, line_spacing_fraction:.05, word_scale_fraction:.03, letter_scale_fraction:.015,
  rotation_degrees:1, word_spacing_fraction:.2 };
export function variation(options={}) {
  const v={...defaults,...options};
  for (const [key,max] of Object.entries(variationLimits)) {
    if (!Number.isFinite(v[key]) || v[key]<0 || v[key]>max) throw StudioError.invalid('Invalid variation setting: '+key);
  }
  return key=>v.enabled?v[key]:0;
}
function number(value, fallback, min, max, label) {
  const n=value??fallback;
  if (!Number.isFinite(n)||n<min||n>max) throw StudioError.invalid('Invalid '+label+'.');
  return n;
}
function roundPy(value) {
  const lower=Math.floor(value), fraction=value-lower;
  if(fraction<.5) return lower;
  if(fraction>.5) return lower+1;
  return lower%2===0?lower:lower+1;
}
function mixedHeightTargets(text) {
  if (!/[A-Za-z]/.test(text) || !/[0-9]/.test(text)) return new Map();
  const targets=new Map();
  for (const run of text.matchAll(/[A-Za-z0-9]+/g)) {
    const value=run[0], letters=[];
    for (let i=0;i<value.length;i++) if (/[A-Za-z]/.test(value[i])) letters.push(i);
    for (let i=0;i<value.length;i++) {
      const char=value[i], index=run.index+i;
      if (/[A-Z]/.test(char)) targets.set(index,1.5);
      else if (/[0-9]/.test(char)) {
        const nearest=letters.reduce((best,next)=>best===null||Math.abs(next-i)<Math.abs(best-i)?next:best,null);
        targets.set(index,nearest===null||/[A-Z]/.test(value[nearest])?1.5:1);
      }
    }
  }
  return targets;
}
async function scaled(sample, scale, angle, anchor=sample.baseline) {
  const w=Math.max(1,roundPy(sample.width*scale)), h=Math.max(1,roundPy(sample.height*scale));
  if (w*h>40_000_000 || w>100_000 || h>8192) throw StudioError.invalid('A scaled sample is too large. Check its metrics.');
  let p=sharp(sample.bytes).resize(w,h,{fit:'fill'});
  if (angle) p=p.rotate(angle,{background:{r:0,g:0,b:0,alpha:0}});
  const {data,info}=await p.png().toBuffer({resolveWithObject:true});
  const baseline=anchor*h/sample.height;
  const a=angle*Math.PI/180, dx=-w/2, dy=baseline-h/2;
  const by=Math.sin(a)*dx+Math.cos(a)*dy+info.height/2;
  const bx=Math.cos(a)*dx-Math.sin(a)*dy+info.width/2;
  return { bytes:data, width:info.width,height:info.height,baseline:by,advance:w,offsetX:-bx };
}
function interpolate(xs, values, x) {
  if (x<=xs[0]) return values[0];
  const last=xs.length-1;
  if (x>=xs[last]) return values[last];
  let low=0, high=last;
  while(high-low>1) { const middle=(low+high)>>1; if(xs[middle]<=x) low=middle; else high=middle; }
  const t=(x-xs[low])/(xs[high]-xs[low]);
  return values[low]*(1-t)+values[high]*t;
}
async function remapRgba(bytes, width, height, outputWidth, outputHeight, mapX, mapY) {
  const {data}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const sourceData=new Float32Array(data.length);
  for(let i=0;i<data.length;i+=4) {
    const alpha=data[i+3]/255;
    sourceData[i]=data[i]/255*alpha; sourceData[i+1]=data[i+1]/255*alpha;
    sourceData[i+2]=data[i+2]/255*alpha; sourceData[i+3]=alpha;
  }
  const allocated=[];
  try {
    const source=cv.matFromArray(height,width,cv.CV_32FC4,sourceData); allocated.push(source);
    const xMap=cv.matFromArray(outputHeight,outputWidth,cv.CV_32FC1,mapX); allocated.push(xMap);
    const yMap=cv.matFromArray(outputHeight,outputWidth,cv.CV_32FC1,mapY); allocated.push(yMap);
    const destination=new cv.Mat(); allocated.push(destination);
    cv.remap(source,destination,xMap,yMap,cv.INTER_CUBIC,cv.BORDER_CONSTANT,new cv.Scalar(0,0,0,0));
    const output=Buffer.alloc(outputWidth*outputHeight*4), pixels=destination.data32F;
    for(let i=0;i<pixels.length;i+=4) {
      const alpha=Math.max(0,Math.min(1,pixels[i+3]));
      output[i+3]=Math.round(alpha*255);
      for(let c=0;c<3;c++) output[i+c]=alpha>1e-6?
        Math.round(Math.max(0,Math.min(1,pixels[i+c]/alpha))*255):0;
    }
    return sharp(output,{raw:{width:outputWidth,height:outputHeight,channels:4}}).png().toBuffer();
  } finally { for(const item of allocated.reverse()) item.delete(); }
}
async function cropVisible(bytes, baseline, advance=null) {
  const {data,info}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  let left=info.width,top=info.height,right=0,bottom=0;
  for(let y=0;y<info.height;y++) for(let x=0;x<info.width;x++)
    if(data[(y*info.width+x)*4+3]) { left=Math.min(left,x); top=Math.min(top,y); right=Math.max(right,x+1); bottom=Math.max(bottom,y+1); }
  if(right<=left||bottom<=top) return {bytes,width:info.width,height:info.height,baseline,advance:advance??info.width};
  const width=right-left,height=bottom-top;
  return {bytes:await sharp(bytes).extract({left,top,width,height}).png().toBuffer(),width,height,
    baseline:baseline-top,advance:advance===null?width:Math.max(1,Math.round(advance)),offsetX:0};
}
async function composeWordRun(glyphs) {
  const left=Math.floor(Math.min(...glyphs.map(g=>g.offset+(g.offsetX||0))));
  const right=Math.ceil(Math.max(...glyphs.map(g=>g.offset+(g.offsetX||0)+g.width)));
  const top=Math.floor(Math.min(...glyphs.map(g=>-g.baseline)));
  const bottom=Math.ceil(Math.max(...glyphs.map(g=>g.height-g.baseline)));
  const width=Math.max(1,right-left), height=Math.max(1,bottom-top);
  if(width*height>40_000_000) throw StudioError.invalid('A rendered word is too large. Reduce handwriting size.');
  const layers=glyphs.map(g=>({input:g.bytes,left:roundPy(g.offset+(g.offsetX||0)-left),
    top:roundPy(-g.baseline-top),blend:'over'}));
  const bytes=await sharp({create:{width,height,channels:4,background:{r:0,g:0,b:0,alpha:0}}})
    .composite(layers).png().toBuffer();
  return cropVisible(bytes,-top);
}
async function varyJoinedWord(glyph, letters, variationAmount, angleAmount, rng) {
  if(!variationAmount&&!angleAmount) return glyph;
  const width=glyph.width,height=glyph.height,baseline=glyph.baseline;
  const sourceX=Array.from({length:width+1},(_,i)=>i);
  const centers=Array.from({length:letters},(_,i)=>(i+.5)*width/letters);
  const centerScales=centers.map(()=>1-variationAmount+2*variationAmount*rng());
  const centerSlopes=centers.map(()=>Math.tan((-angleAmount+2*angleAmount*rng())*Math.PI/180));
  const scales=sourceX.map(x=>interpolate(centers,centerScales,x));
  const slopes=sourceX.map(x=>interpolate(centers,centerSlopes,x));
  const targetX=new Float64Array(width+1), offsets=new Float64Array(width+1);
  for(let i=1;i<=width;i++) {
    targetX[i]=targetX[i-1]+(scales[i-1]+scales[i])/2;
    offsets[i]=offsets[i-1]+(slopes[i-1]+slopes[i])/2;
  }
  const centerOffset=interpolate(sourceX,offsets,width/2);
  for(let i=0;i<offsets.length;i++) offsets[i]-=centerOffset;
  let top=Infinity,bottom=-Infinity;
  for(let i=0;i<=width;i++) {
    top=Math.min(top,-baseline*scales[i]+offsets[i]);
    bottom=Math.max(bottom,(height-baseline)*scales[i]+offsets[i]);
  }
  top=Math.floor(top)-3; bottom=Math.ceil(bottom)+3;
  const pad=Math.ceil(Math.max(Math.abs(baseline),Math.abs(height-baseline))*Math.abs(Math.tan(angleAmount*Math.PI/180)))+4;
  const outputWidth=Math.max(1,Math.ceil(targetX[width])+2*pad), outputHeight=Math.max(1,bottom-top);
  const mapX=new Float32Array(outputWidth*outputHeight), mapY=new Float32Array(mapX.length);
  for(let x=0;x<outputWidth;x++) {
    const column=x-pad;
    let source=interpolate(targetX,sourceX,column);
    if(column<0) source=column;
    else if(column>targetX[width]) source=width+column-targetX[width];
    const scale=interpolate(sourceX,scales,source), offset=interpolate(sourceX,offsets,source);
    const slope=interpolate(sourceX,slopes,source);
    for(let y=0;y<outputHeight;y++) {
      const index=y*outputWidth+x, sourceY=(y+top-offset)/scale+baseline;
      mapY[index]=sourceY; mapX[index]=source-(sourceY-baseline)*slope;
    }
  }
  const remapped=await remapRgba(glyph.bytes,width,height,outputWidth,outputHeight,mapX,mapY);
  return cropVisible(remapped,-top);
}
async function composeNaturalLine(line, vary, rng) {
  const top=Math.floor(Math.min(...line.items.map(g=>-g.baseline)));
  const bottom=Math.ceil(Math.max(...line.items.map(g=>g.height-g.baseline)));
  const width=Math.max(1,Math.ceil(line.width)), height=Math.max(1,bottom-top);
  const layers=line.items.map(g=>({input:g.bytes,left:roundPy(g.x),top:roundPy(-g.baseline-top),blend:'over'}));
  let bytes=await sharp({create:{width,height,channels:4,background:{r:0,g:0,b:0,alpha:0}}})
    .composite(layers).png().toBuffer();
  let baseline=-top;
  const wave=vary('baseline_wave_mm')*300/25.4;
  const slope=(-vary('slope_degrees')+2*vary('slope_degrees')*rng())*Math.PI/180;
  if(!wave&&!slope) return {bytes,width,height,baseline,advance:width};
  const phase=rng()*2*Math.PI, offsets=Array.from({length:width},(_,x)=>Math.tan(slope)*x+
    wave*Math.sin(2*Math.PI*x/Math.max(1,width)+phase));
  const upper=Math.floor(Math.min(...offsets))-3, lower=Math.ceil(Math.max(...offsets))+3;
  const outputHeight=Math.max(1,height+lower-upper), mapX=new Float32Array(width*outputHeight), mapY=new Float32Array(mapX.length);
  for(let y=0;y<outputHeight;y++) for(let x=0;x<width;x++) {
    const index=y*width+x; mapX[index]=x; mapY[index]=y+upper-offsets[x];
  }
  bytes=await remapRgba(bytes,width,height,width,outputHeight,mapX,mapY);
  return cropVisible(bytes,baseline-upper);
}
// Coordinates and sizes are in pixels at the requested x-height.
async function* layout(text, library, opts) {
  const {xHeight, overlap, wordSpacing, maxWidth, rng, vary}=opts;
  const uniform=(n)=> -n+2*n*rng();
  const numberSpacing=opts.numberSpacing??wordSpacing;
  const missing=new Set();
  const available=s=>library.get(s)||[];
  const tokens=text.match(/[A-Za-z]+| +|\n|[^A-Za-z \n]/g)||[];
  for (const token of tokens) if (!/^\s+$/.test(token)&&!available(token).length)
    for (const ch of token) if (!available(ch).length) missing.add(ch);
  if (missing.size) throw StudioError.invalid('Missing usable samples for: '+[...missing].sort().join(', '));
  let current=[], width=0, pendingSpaces=0;
  const finish=async()=>{
    const line=current.length?await composeNaturalLine({items:current,width},vary,rng):null;
    current=[]; width=0; pendingSpaces=0;
    return line;
  };
  const chunks=[...text.matchAll(/ +|\n|[0-9]+\.(?=[A-Za-z])|[^ \n]+/g)], cache=new Map();
  const targets=mixedHeightTargets(text);
  let afterNumberPeriod=false;
  for (const match of chunks) {
    const chunk=match[0];
    if (chunk==='\n') { yield await finish(); afterNumberPeriod=false; continue; }
    if (chunk.startsWith(' ')) {
      pendingSpaces+=chunk.length;
      continue;
    }
    const spaces=pendingSpaces||(!pendingSpaces&&afterNumberPeriod&&/^[A-Za-z]/.test(chunk)?1:0);
    const glyphs=[]; let wordWidth=0;
    const wordScale=1+uniform(vary('word_scale_fraction'));
    const parts=[...chunk.matchAll(/[A-Za-z]+|[^A-Za-z]/g)];
    for (const part of parts) {
      const token=part[0], whole=token.length>1&&available(token).length>0;
      const values=whole?[token]:[...token];
      for (let i=0;i<values.length;i++) {
        const value=values[i], variants=available(value);
        if (!variants.length) throw StudioError.invalid('Missing usable samples for: '+value);
        const sample=rng.choice(variants);
        let anchor=sample.baseline, scale=xHeight/(sample.baseline-sample.xHeight);
        const target=value.length===1?targets.get(match.index+part.index+i):undefined;
        if(target!==undefined&&sample.inkBottom>sample.inkTop) {
          anchor=/[0-9]/.test(value)?sample.inkBottom:sample.baseline;
          const visibleHeight=anchor-sample.inkTop;
          if(visibleHeight>0) scale=xHeight*target/visibleHeight;
        }
        const letterScale=whole?1:1+uniform(vary('letter_scale_fraction'));
        const punctuation=/[^A-Za-z0-9]/.test(value)&&value.length===1?
          (opts.punctuationRandom===false?1.4:1.3+rng()*.2):1;
        scale*=wordScale*letterScale*punctuation;
        const angle=whole?0:uniform(vary('rotation_degrees')), key=sample.id+':'+scale+':'+angle+':'+anchor;
        let glyph=cache.get(key);
        if(!glyph) {
          glyph=await scaled(sample,scale,angle,anchor);
          if(cache.size<1000) cache.set(key,glyph);
        }
        if(whole) glyph=await varyJoinedWord(glyph,token.length,vary('letter_scale_fraction'),vary('rotation_degrees'),rng);
        glyphs.push({...glyph,offset:wordWidth});
        wordWidth+=glyph.advance;
        if(i<values.length-1) wordWidth-=Math.min(overlap*wordScale,glyph.advance*.15);
      }
    }
    const word=await composeWordRun(glyphs);
    let gap=0;
    for(let i=0;i<spaces;i++) {
      const base=afterNumberPeriod&&i===0?numberSpacing:wordSpacing;
      gap+=xHeight*base*(1+uniform(vary('word_spacing_fraction')));
    }
    pendingSpaces=0;
    if(current.length&&width+gap+word.width>maxWidth) { yield await finish(); gap=0; }
    if(gap+word.width>maxWidth) throw StudioError.invalid('A word exceeds the printable width. Reduce handwriting size.');
    width+=gap;
    current.push({...word,x:roundPy(width)});
    width+=word.width;
    afterNumberPeriod=/^[0-9]+\.$/.test(chunk);
  }
  yield await finish();
}
export async function renderPng(text, library, options={}) {
  const xHeight=number(options.x_height,32,1,256,'x-height'), overlap=number(options.overlap,1,0,xHeight*.15,'overlap');
  const wordSpacing=number(options.word_spacing,.6,0,100000/xHeight,'word spacing');
  const gap=number(options.line_gap,12,0,128,'line gap');
  const maxWidth=options.wrap_width===null?100000:number(options.wrap_width,1100,200,10000,'wrap width');
  text=cleanText(text,options.clean_paste??true);
  if (!text.trim()||text.length>5000) throw StudioError.invalid('Provide between 1 and 5,000 characters of draft text.');
  const rng=random(options.seed||0), vary=variation({enabled:false});
  const drawn=[];
  for await(const line of layout(text,library,{xHeight,overlap,wordSpacing,maxWidth,rng,vary})) drawn.push(line);
  const ascent=Math.max(xHeight,...drawn.filter(Boolean).map(l=>l.baseline));
  const descent=Math.max(0,...drawn.filter(Boolean).map(l=>l.height-l.baseline));
  const margin=Math.max(8,xHeight), pitch=Math.max(Math.round(xHeight*1.6)+gap,ascent+descent+gap);
  const width=Math.ceil(Math.max(1,...drawn.filter(Boolean).map(l=>l.width)))+2*margin;
  const height=2*margin+drawn.length*pitch;
  if (width*height>40_000_000 || Math.max(width,height)>100000) throw StudioError.invalid('Draft preview is too large.');
  const layers=[];
  drawn.forEach((line,i)=>{ if(line) layers.push({input:line.bytes,left:margin,
    top:roundPy(margin+i*pitch+ascent-line.baseline),blend:'over'}); });
  let canvas=sharp({create:{width,height,channels:3,background:'white'}});
  if (layers.length) canvas=canvas.composite(layers);
  return canvas.png().toBuffer();
}
export async function renderPdf(text, library, options={}) {
  const xMm=number(options.x_height_mm,2.8,2,6,'x-height'), spacing=number(options.line_spacing_mm,8,4,20,'line spacing');
  const margin=number(options.margin_mm,20,10,40,'margin'), marginVar=number(options.margin_variation_mm,.2,0,2,'margin variation');
  const overlap=number(options.overlap,1,0,4.8), requestedSpacing=number(options.word_spacing,.78125,0,1000,'word spacing');
  text=cleanText(text,options.clean_paste??false);
  if (!text.trim()||text.length>5000) throw StudioError.invalid('Provide between 1 and 5,000 characters of draft text.');
  const trimmed=new Map();
  for(const [value,variants] of library) {
    const items=[];
    for(const sample of variants) {
      if(!sample.bounds) continue;
      const b=sample.bounds;
      const bytes=await sharp(sample.bytes).extract(b).png().toBuffer();
      items.push({...sample,bytes,width:b.width,height:b.height,baseline:sample.baseline-b.top,
        xHeight:sample.xHeight-b.top,inkTop:sample.inkTop-b.top,inkBottom:sample.inkBottom-b.top});
    }
    if(items.length) trimmed.set(value,items);
  }
  const seed=options.seed||0;
  const px=300/25.4, xHeight=xMm*px, rng=random(seed), marginRng=random(`handwriting-page-margins:${seed}`),
    vary=variation(options.variation);
  const wordSpacing=Math.max(requestedSpacing,1.75/xMm/(1-vary('word_spacing_fraction')));
  const numberSpacing=Math.max(wordSpacing,1.8/xMm/(1-vary('word_spacing_fraction')));
  const uniform=n=>-n+2*n*rng();
  const marginRange=options.variation?.enabled===false?0:marginVar;
  const pageWidth=Math.round(210*px), pageHeight=Math.round(297*px);
  const largestMargin=Math.ceil((margin+marginRange)*px);
  const maxWidth=Math.floor(pageWidth-2*largestMargin-2*vary('margin_jitter_mm')*px-vary('indent_drift_mm')*px-4);
  const lines=layout(text,trimmed,{xHeight,overlap:overlap*xHeight/32,wordSpacing,numberSpacing,maxWidth,rng,vary,
    punctuationRandom:options.variation?.enabled!==false});
  const doc=new PDFDocument({autoFirstPage:false,size:'A4',margin:0,info:{Title:options.title||'Handwriting draft'}});
  const chunks=[];
  const finished=new Promise((resolve,reject)=>{
    doc.on('data',chunk=>chunks.push(chunk));
    doc.on('error',reject);
    doc.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  const pagePointsWidth=210*72/25.4, pagePointsHeight=297*72/25.4;
  let pages=0, layers=[], margins, nextBaseline=0, bottom=0, previousBottom=0;
  const beginPage=()=>{
    if(++pages>200) throw StudioError.invalid('The draft exceeds the 200-page export limit.');
    const pageUniform=n=>-n+2*n*marginRng();
    margins={left:(margin+pageUniform(marginRange))*px,right:(margin+pageUniform(marginRange))*px,
      top:(margin+pageUniform(marginRange))*px,bottom:(margin+pageUniform(marginRange))*px};
    nextBaseline=margins.top; bottom=pageHeight-margins.bottom; previousBottom=0; layers=[];
  };
  const finishPage=async()=>{
    const raster=await sharp({create:{width:pageWidth,height:pageHeight,channels:3,background:'#ffffff'}})
      .composite(layers).png().toBuffer();
    doc.addPage({size:'A4',margin:0});
    doc.image(raster,0,0,{width:pagePointsWidth,height:pagePointsHeight});
  };
  try {
    beginPage();
    for await (const renderedLine of lines) {
      if(!renderedLine) {
        const blankPitch=spacing*px*(1+uniform(vary('line_spacing_fraction')));
        if(nextBaseline+blankPitch>bottom) { await finishPage(); beginPage(); }
        nextBaseline+=blankPitch;
        continue;
      }
      const ascent=renderedLine.baseline;
      let baseline=Math.max(nextBaseline,margins.top+ascent,previousBottom+.3*px+ascent);
      let top=roundPy(baseline-ascent);
      if(top+renderedLine.height>bottom) {
        await finishPage(); beginPage();
        baseline=Math.max(nextBaseline,margins.top+ascent,previousBottom+.3*px+ascent);
        top=roundPy(baseline-ascent);
        if(top+renderedLine.height>bottom) throw StudioError.invalid('A handwriting line is taller than the printable page area.');
      }
      const progress=Math.min(1,Math.max(0,(baseline-margins.top)/(pageHeight-margins.top-margins.bottom)));
      const left=margins.left+vary('margin_jitter_mm')*px+uniform(vary('margin_jitter_mm'))*px+
        vary('indent_drift_mm')*px*progress;
      const x=roundPy(left), y=top;
      if(x<Math.floor(margins.left)||y<Math.floor(margins.top)||
          x+renderedLine.width>pageWidth-margins.right||y+renderedLine.height>bottom)
        throw StudioError.invalid('A rendered line exceeds the page margins. Check sample metrics.');
      layers.push({input:renderedLine.bytes,left:x,top:y,blend:'over'});
      previousBottom=y+renderedLine.height;
      nextBaseline=baseline+spacing*px*(1+uniform(vary('line_spacing_fraction')));
    }
    await finishPage();
    doc.end();
    return {bytes:await finished,pages};
  } catch(error) {
    doc.destroy();
    throw error;
  }
}
