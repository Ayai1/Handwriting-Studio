import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { cv, mat, fromMat, png, cropRaw, extractCharacter } from './images.js';
import { categories, words } from './catalog.js';
import { StudioError } from './error.js';

export const sheets = ['letters-words', 'capitals-numbers-punctuation', 'numbers-symbols'];
const W = 595.2756, H = 841.8898, S = 2.5;
const markers = [[18, 18], [W-18, 18], [W-18, H-18], [18, H-18]];
const codes = [[0,1,0], [1,1,0], [1,0,1]], codePoints = [[480,42],[492,42],[504,42]];
const entries = [
  [...categories[0].values, ...words],
  [...categories[1].values, ...categories[2].values, ...'. ,:;?!\'"()-/'.replaceAll(' ', '')],
  [...categories[2].values, ...categories[3].values]
];
export function cells(sheet) {
  const index = sheets.indexOf(sheet);
  if (index < 0) throw StudioError.invalid('Unknown template sheet.');
  const width = (W - 64) / 3, rows = index === 2 ? 14 : 16, height = index === 2 ? 52 : 45;
  return entries[index].map((value, i) => {
    const left = 32 + Math.floor(i / rows) * width, top = 66 + (i % rows) * height;
    return { value, left, top, width, height, capture: [left+6, top+12, left+width-6, top+height-2],
      baseline: top + (index === 2 ? 37 : 33), xHeight: top + (index === 2 ? 25 : 23),
      ascender: top + (index === 2 ? 16 : 17) };
  });
}
export function templatePdf(sheet) {
  const selected = sheet ? [sheet] : sheets;
  if (selected.some(s => !sheets.includes(s))) throw StudioError.invalid('Unknown template sheet.');
  const doc = new PDFDocument({ autoFirstPage: false, size: [W,H], margin: 0, info: { Title: 'Handwriting Studio capture sheet' } });
  return new Promise((resolve, reject) => {
    const chunks = []; doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    for (const current of selected) {
      doc.addPage({ size: [W,H], margin: 0 });
      markers.forEach(([x,y], i) => {
        doc.fillColor('black').rect(x-7,y-7,14,14).fill();
        if (!i) { doc.fillColor('white').rect(x-4.5,y-4.5,9,9).fill(); doc.fillColor('black').rect(x-2,y-2,4,4).fill(); }
      });
      codes[sheets.indexOf(current)].forEach((v,i) => { if (v) doc.rect(codePoints[i][0]-3,39,6,6).fill('black'); });
      doc.rect(513,39,6,6).fill('black');
      const label = ['Letters and words','Capitals, numbers and punctuation','Numbers and symbols'][sheets.indexOf(current)];
      doc.fillColor('black').font('Helvetica-Bold').fontSize(15).text('Handwriting Studio - '+label,40,21,{ lineBreak:false });
      doc.font('Helvetica').fontSize(8).text('Top = ascenders, middle = x-height, bottom = baseline. Keep corner markers visible.',40,41,{ lineBreak:false });
      for (const c of cells(current)) {
        doc.lineWidth(.45).strokeColor([140,140,140]).rect(c.left,c.top,c.width,c.height).stroke();
        doc.fillColor('black').fontSize(7).text(c.value,c.left+6,c.top+1,{lineBreak:false});
        doc.strokeColor([179,217,235]);
        for (const y of [c.ascender,c.xHeight,c.baseline]) doc.moveTo(c.capture[0],y).lineTo(c.capture[2],y).stroke();
      }
    }
    doc.end();
  });
}
function candidates(binary, area) {
  const contours = new cv.MatVector(), hierarchy = new cv.Mat();
  const anchors = [], solids = [];
  try {
    cv.findContours(binary, contours, hierarchy, cv.RETR_TREE, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i), polygon = new cv.Mat();
      try {
        const size = cv.contourArea(contour);
        if (size < Math.max(16, area*.00004) || size > area*.02) continue;
        cv.approxPolyDP(contour, polygon, .035*cv.arcLength(contour,true),true);
        if (polygon.rows !== 4 || !cv.isContourConvex(polygon)) continue;
        const rect = cv.boundingRect(polygon);
        if (rect.width/rect.height < .4 || rect.width/rect.height > 2.5 || size/(rect.width*rect.height) < .48) continue;
        const data = polygon.data32S, point = [0,0];
        for (let j=0;j<4;j++) { point[0]+=data[j*2]/4; point[1]+=data[j*2+1]/4; }
        const child = hierarchy.data32S[i*4+2];
        let ratio = 0;
        if (child >= 0) { const h = contours.get(child); ratio = cv.contourArea(h)/size; h.delete(); }
        if (ratio >= .18 && ratio <= .65) anchors.push([point,size]);
        else if (ratio < .12) solids.push([point,size]);
      } finally { contour.delete(); polygon.delete(); }
    }
  } finally { contours.delete(); hierarchy.delete(); }
  return [anchors,solids];
}
function hullArea(points) {
  const center = [0,1].map(i => points.reduce((sum,p)=>sum+p[i],0)/4);
  const sorted = [...points].sort((a,b)=>Math.atan2(a[1]-center[1],a[0]-center[0])-Math.atan2(b[1]-center[1],b[0]-center[0]));
  let area = 0, sign = 0;
  for (let i=0;i<4;i++) {
    const a=sorted[i], b=sorted[(i+1)%4], c=sorted[(i+2)%4];
    const cross=(b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]);
    if (!cross || (sign && Math.sign(cross)!==sign)) return [0,sorted];
    sign=Math.sign(cross); area+=a[0]*b[1]-b[0]*a[1];
  }
  return [Math.abs(area)/2,sorted];
}
function detect(rgb) {
  const gray=new cv.Mat(), global=new cv.Mat(), local=new cv.Mat();
  let best=null, bestArea=0;
  try {
    cv.cvtColor(rgb,gray,cv.COLOR_RGB2GRAY);
    cv.threshold(gray,global,0,255,cv.THRESH_BINARY_INV|cv.THRESH_OTSU);
    cv.adaptiveThreshold(gray,local,255,cv.ADAPTIVE_THRESH_GAUSSIAN_C,cv.THRESH_BINARY_INV,41,9);
    for (const binary of [global,local]) {
      const [anchors,solids] = candidates(binary,gray.rows*gray.cols);
      for (const [anchor,area] of anchors) {
        const options=solids.filter(([,a])=>a/area>=.35&&a/area<=2.8).sort((a,b)=>Math.abs(a[1]/area-1)-Math.abs(b[1]/area-1)).slice(0,24);
        for (let i=0;i<options.length;i++) for (let j=i+1;j<options.length;j++) for (let k=j+1;k<options.length;k++) {
          const [spread,ordered]=hullArea([anchor,options[i][0],options[j][0],options[k][0]]);
          if (spread < gray.rows*gray.cols*.12 || spread <= bestArea) continue;
          const start=ordered.indexOf(anchor);
          best=[...ordered.slice(start),...ordered.slice(0,start)]; bestArea=spread;
        }
      }
    }
  } finally { gray.delete(); global.delete(); local.delete(); }
  if (!best) throw StudioError.invalid('Could not find all four corner markers. Photograph the full page with all markers visible.');
  return best;
}
async function flatten(image) {
  const scale=Math.min(1,1800/Math.max(image.width,image.height));
  const { data,info }=await sharp(image.data,{raw:{width:image.width,height:image.height,channels:3}})
    .resize(Math.max(1,Math.round(image.width*scale)),Math.max(1,Math.round(image.height*scale)),{fit:'fill'}).raw().toBuffer({resolveWithObject:true});
  if (Math.min(info.width,info.height)<41) throw StudioError.invalid('Image is too small to locate the four corner markers.');
  const small=cv.matFromArray(info.height,info.width,cv.CV_8UC3,data);
  let points;
  try { points=detect(small).map(([x,y])=>[x*image.width/info.width,y*image.height/info.height]); } finally { small.delete(); }
  const src=cv.matFromArray(4,1,cv.CV_32FC2,points.flat()), dst=cv.matFromArray(4,1,cv.CV_32FC2,markers.flat().map(x=>x*S));
  const transform=cv.getPerspectiveTransform(src,dst), original=mat(image), output=new cv.Mat();
  try {
    cv.warpPerspective(original,output,transform,new cv.Size(Math.round(W*S),Math.round(H*S)),cv.INTER_LINEAR,cv.BORDER_CONSTANT,new cv.Scalar(255,255,255,255));
    return fromMat(output,3);
  } finally { for (const m of [src,dst,transform,original,output]) m.delete(); }
}
function headerBit(page,x,y) {
  const cx=Math.round(x*S), cy=Math.round(y*S), radius=Math.max(1,Math.round(1.5*S));
  const sample=(y1,y2)=> {
    const values=[];
    for (let yy=y1;yy<=y2;yy++) for (let xx=cx-radius;xx<=cx+radius;xx++) {
      const i=(yy*page.width+xx)*3; values.push((page.data[i]*.299+page.data[i+1]*.587+page.data[i+2]*.114));
    }
    return values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  };
  const bg=sample(cy-5*radius,cy-2*radius), center=sample(cy-radius,cy+radius);
  if (bg<90 || (center>=bg-60&&center<=bg-30)) throw StudioError.invalid('The sheet code is unclear. Photograph the full page with the header visible.');
  return Number(center<bg-60);
}
function removeGuides(image, rows) {
  const data=Buffer.from(image.data), {width:w,height:h}=image;
  for (let y=0;y<h;y++) {
    if (!rows.some(r=>Math.abs(y-r)<=7)) continue;
    const near=Array.from({length:h},(_,i)=>i).filter(i=>rows.every(r=>Math.abs(i-r)>7)).sort((a,b)=>Math.abs(a-y)-Math.abs(b-y)).slice(0,8);
    if (near.length<3) continue;
    const papers=[], darkness=[]; let light=0;
    for (let x=0;x<w;x++) {
      const paper=[0,1,2].map(c=>near.map(yy=>image.data[(yy*w+x)*3+c]).sort((a,b)=>a-b)[Math.floor(.8*(near.length-1))]);
      const i=(y*w+x)*3, d=paper.reduce((sum,v,c)=>sum+v-image.data[i+c],0)/3;
      const eligible=Math.min(...image.data.subarray(i,i+3))>150&&d>=3&&d<=65;
      papers.push(paper); darkness.push(eligible?d:0); if (eligible) light++;
    }
    if (light<w*.35) continue;
    const ds=darkness.filter(Boolean).sort((a,b)=>a-b), median=ds[Math.floor(ds.length/2)];
    const chosen=darkness.map(d=>d>0&&Math.abs(d-median)<=Math.max(5,median*.6));
    if (chosen.filter(Boolean).length<w*.35) continue;
    for (let x=0;x<w;x++) if (chosen[x]) for (let c=0;c<3;c++) data[(y*w+x)*3+c]=papers[x][c];
  }
  return { ...image,data };
}
function trim(image) {
  let l=image.width,t=image.height,r=0,b=0;
  for (let y=0;y<image.height;y++) for (let x=0;x<image.width;x++) if (image.data[(y*image.width+x)*4+3]) {
    l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x+1);b=Math.max(b,y+1);
  }
  if (r<=l) return null;
  l=Math.max(0,l-2);t=Math.max(0,t-2);r=Math.min(image.width,r+2);b=Math.min(image.height,b+2);
  return { image:cropRaw(image,{left:l,top:t,right:r,bottom:b}), top:t };
}
export async function cleanTemplate(original,value,guides,baseline,xHeight) {
  const extracted=await extractCharacter(removeGuides(original,guides));
  if (!extracted.foreground) return null;
  const rgba=extracted.image, nominal=baseline-xHeight;
  // Estimate the body height of these joined words from the relevant portion of the ink.
  const ranges={with:[0,.34],for:[.36,1],or:[0,1],on:[0,1]};
  const range=ranges[value];
  if (range) {
    let left=rgba.width,right=0;
    for(let y=0;y<rgba.height;y++) for(let x=0;x<rgba.width;x++)
      if(rgba.data[(y*rgba.width+x)*4+3]>=96) {left=Math.min(left,x);right=Math.max(right,x+1);}
    const tops=[], bottoms=[];
    for(let x=left+Math.round((right-left)*range[0]);x<left+Math.round((right-left)*range[1]);x++) {
      let top=rgba.height, bottom=0;
      for(let y=Math.max(0,Math.floor(baseline-1.8*nominal));y<Math.min(rgba.height,baseline+.4*nominal+1);y++)
        if(rgba.data[(y*rgba.width+x)*4+3]>=96) {top=Math.min(top,y);bottom=y+1;}
      if(bottom-top>=3) {tops.push(top);bottoms.push(bottom);}
    }
    if(tops.length>=5) {
      tops.sort((a,b)=>a-b);bottoms.sort((a,b)=>a-b);
      const base=Math.max(baseline-.3*nominal,Math.min(baseline+.3*nominal,bottoms[Math.floor(.85*(bottoms.length-1))]));
      const height=base-tops[Math.floor(.2*(tops.length-1))];
      if(height>=.45*nominal&&height<=1.5*nominal) {baseline=base;xHeight=base-height;}
    }
  }
  const trimmed=trim(rgba);
  if(!trimmed) return null;
  return {bytes:await png(trimmed.image),baseline_y:baseline-trimmed.top,x_height_y:xHeight-trimmed.top};
}
export function storedGuideGeometry(width,height) {
  for(const sheet of ['letters-words','numbers-symbols']) {
    const c=cells(sheet)[0], box=c.capture.map(v=>Math.round(v*S));
    if(Math.abs(width-(box[2]-box[0]))<=1&&Math.abs(height-(box[3]-box[1]))<=1) {
      const baseline=c.baseline*S-box[1], xHeight=c.xHeight*S-box[1];
      return {baseline,xHeight,guides:[baseline,xHeight,c.ascender*S-box[1]]};
    }
  }
  throw StudioError.invalid('Unrecognized template cell size '+width+'x'+height+'.');
}
export async function importSheet(image) {
  const page=await flatten(image);
  const bits=codePoints.map(([x,y])=>headerBit(page,x,y)).join('');
  const index=bits==='000'?0:codes.findIndex(c=>c.join('')===bits);
  if (index<0) throw StudioError.invalid('The sheet code is unrecognized. Check that the header is visible.');
  const sheet=sheets[index], three=headerBit(page,516,42), imported=[], skipped=[];
  for (const c of cells(sheet)) {
    const [left,top,right,bottom]=c.capture.map(v=>Math.round(v*S));
    const original=cropRaw(page,{left,top,right,bottom});
    const baseline=c.baseline*S-top, xHeight=c.xHeight*S-top;
    const guides=[baseline,xHeight]; if (three) guides.push(c.ascender*S-top);
    const cleaned=await cleanTemplate(original,c.value,guides,baseline,xHeight);
    if (!cleaned) { skipped.push({value:c.value,reason:'Empty or insufficiently clear foreground'}); continue; }
    imported.push({value:c.value,original:await png(original),processed:cleaned.bytes,
      width:original.width,height:original.height,baseline_y:cleaned.baseline_y,x_height_y:cleaned.x_height_y});
  }
  return { sheet,imported,skipped };
}
