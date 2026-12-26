import sharp from 'sharp';
import cvModule from '@techstark/opencv-js';
import path from 'node:path';
import { StudioError } from './error.js';

const initialized = await new Promise(resolve => cvModule.then(module => resolve({ module })));
export const cv = initialized.module;
export const png = image => sharp(image.data, { raw: { width: image.width, height: image.height, channels: image.channels } }).png().toBuffer();
export async function raw(input, channels = 3) {
  const pipeline = sharp(input, { limitInputPixels: 25_000_000 }).rotate().flatten({ background: '#fff' }).toColourspace('srgb');
  if (channels === 1) pipeline.greyscale();
  else if (channels === 4) pipeline.ensureAlpha();
  else pipeline.removeAlpha();
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}
export function mat(image) {
  const type=[null,cv.CV_8UC1,cv.CV_8UC2,cv.CV_8UC3,cv.CV_8UC4][image.channels];
  return cv.matFromArray(image.height,image.width,type,image.data);
}
export function fromMat(m, channels = 1) {
  return { data: Buffer.from(m.data), width: m.cols, height: m.rows, channels };
}
export async function validateUpload(file) {
  if (!file) throw StudioError.invalid('An image file is required');
  const ext = path.extname(file.originalname).toLowerCase();
  if (!['.jpg', '.jpeg', '.png'].includes(ext)) throw new StudioError(415, 'Only JPG, JPEG and PNG images are supported');
  const data = file.buffer;
  if (data.length > 10 * 1024 * 1024) throw new StudioError(413, 'Image exceeds the upload size limit');
  let meta, oriented;
  try {
    meta = await sharp(data, { limitInputPixels: 25_000_000 }).metadata();
    if (!meta.width || !meta.height) throw new StudioError(400, 'Invalid or damaged image');
    if (meta.width * meta.height > 25_000_000) throw new StudioError(413, 'Image dimensions exceed the limit');
    if ((ext === '.png' && meta.format !== 'png') || (ext !== '.png' && meta.format !== 'jpeg')) {
      throw new StudioError(415, 'Image content does not match its extension');
    }
    oriented = await raw(data);
  } catch (e) {
    if (e instanceof StudioError) throw e;
    throw new StudioError(400, 'Invalid or damaged image');
  }
  return { data, oriented, original_name: path.basename(file.originalname.replaceAll('\\', '/')).slice(0, 255),
    suffix: meta.format === 'png' ? '.png' : '.jpg', media_type: meta.format === 'png' ? 'image/png' : 'image/jpeg',
    size_bytes: data.length, width: meta.width, height: meta.height };
}
export function cropRaw(image, box) {
  const { left, top, right, bottom } = box;
  if (![left, top, right, bottom].every(Number.isInteger) || left < 0 || top < 0 ||
      right <= left || bottom <= top || right > image.width || bottom > image.height) {
    throw StudioError.invalid('Crop must fit within the oriented original image');
  }
  const width = right - left, height = bottom - top, channels = image.channels;
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * image.width + left) * channels;
    image.data.copy(data, y * width * channels, start, start + width * channels);
  }
  return { data, width, height, channels };
}
export async function extractCharacter(image) {
  const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
  let preview = image;
  if (scale < 1) {
    const { data, info } = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
      .resize(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)), { fit: 'fill' })
      .raw().toBuffer({ resolveWithObject: true });
    preview = { data, width: info.width, height: info.height, channels: 3 };
  }
  const allocated = [];
  const make = () => { const m = new cv.Mat(); allocated.push(m); return m; };
  let alpha, maximum = 0, fraction = 0;
  try {
    const rgb = mat(preview); allocated.push(rgb);
    const gray = make(), background = make(), darkness = make(), binary = make(), labels = make(), stats = make(), centroids = make();
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    let k = Math.max(31, Math.floor(Math.min(gray.rows, gray.cols) / 4)); if (k % 2 === 0) k++;
    const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k)); allocated.push(kernel);
    cv.morphologyEx(gray, background, cv.MORPH_CLOSE, kernel);
    cv.GaussianBlur(background, background, new cv.Size(0, 0), k / 6);
    cv.subtract(background, gray, darkness);
    const threshold = Math.max(12, cv.threshold(darkness, binary, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU));
    const mask = Buffer.alloc(darkness.data.length);
    for (let i = 0; i < mask.length; i++) {
      maximum = Math.max(maximum, darkness.data[i]);
      mask[i] = Math.max(0, Math.min(255, Math.floor((darkness.data[i] - threshold * .5) / threshold * 255)));
      binary.data[i] = mask[i] ? 1 : 0;
    }
    const count = cv.connectedComponentsWithStats(binary, labels, stats, centroids, 8, cv.CV_32S);
    let ink = 0;
    for (let i = 0; i < mask.length; i++) {
      const label = labels.data32S[i];
      if (!label || label >= count || stats.data32S[label * 5 + cv.CC_STAT_AREA] < 3) mask[i] = 0;
      if (mask[i]) ink++;
    }
    fraction = ink / mask.length;
    alpha = mask;
  } finally { for (const m of allocated.reverse()) m.delete(); }
  if (preview.width !== image.width || preview.height !== image.height) {
    alpha = await sharp(alpha, { raw: { width: preview.width, height: preview.height, channels: 1 } })
      .resize(image.width, image.height, { fit: 'fill' }).greyscale().raw().toBuffer();
  }
  const rgba = Buffer.alloc(image.width * image.height * 4);
  for (let i = 0; i < alpha.length; i++) {
    rgba[i * 4] = image.data[i * 3]; rgba[i * 4 + 1] = image.data[i * 3 + 1];
    rgba[i * 4 + 2] = image.data[i * 3 + 2]; rgba[i * 4 + 3] = alpha[i];
  }
  const warnings = [];
  if (!fraction) warnings.push('No foreground remains after removing tiny specks. Check the crop.');
  else if (maximum < 24) warnings.push('Low-contrast strokes were detected. Check the extracted foreground.');
  else if (fraction < .002) warnings.push('Very little foreground was detected. Check the crop.');
  if (fraction > .65) warnings.push('The crop contains a large foreground area. Check the background.');
  const result = { data: rgba, width: image.width, height: image.height, channels: 4 };
  return { image: result, bytes: await png(result), foreground: fraction > 0, warnings };
}
function runs(values, gap) {
  const out = []; let start = -1, previous = -1;
  for (let i = 0; i < values.length; i++) if (values[i]) {
    if (start < 0) start = i;
    else if (i - previous > gap + 1) { out.push([start, previous + 1]); start = i; }
    previous = i;
  }
  if (start >= 0) out.push([start, previous + 1]);
  return out;
}
export function segment(image) {
  const { width: w, height: h, data, channels } = image;
  const rows = new Uint8Array(h);
  const ink = (x, y) => data[(y * w + x) * channels] < 128;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(x, y)) { rows[y] = 1; break; }
  const boxes = [];
  for (const [top, bottom] of runs(rows, Math.max(2, Math.round(h * .004)))) {
    const cols = new Uint8Array(w);
    for (let x = 0; x < w; x++) for (let y = top; y < bottom; y++) if (ink(x, y)) { cols[x] = 1; break; }
    for (const [left, right] of runs(cols, Math.max(1, Math.round(w * .0015)))) {
      let t = bottom, b = top;
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (ink(x, y)) { t = Math.min(t, y); b = Math.max(b, y + 1); break; }
      boxes.push({ left, top: t, right, bottom: b });
      if (boxes.length >= 2001) return boxes;
    }
  }
  return boxes;
}
function deskew(image) {
  const allocated=[]; const make=()=>{const m=new cv.Mat();allocated.push(m);return m;};
  try {
    const rgb=mat(image); allocated.push(rgb);
    const preview=make(),gray=make(),edges=make(),lines=make();
    const ratio=Math.min(1,1000/Math.max(image.width,image.height));
    cv.resize(rgb,preview,new cv.Size(Math.max(1,Math.round(image.width*ratio)),Math.max(1,Math.round(image.height*ratio))));
    cv.cvtColor(preview,gray,cv.COLOR_RGB2GRAY); cv.Canny(gray,edges,60,150);
    cv.HoughLinesP(edges,lines,1,Math.PI/180,35,Math.max(30,Math.floor(preview.cols*.18)),8);
    const angles=[];
    for(let i=0;i+3<lines.data32S.length;i+=4) {
      const [x1,y1,x2,y2]=lines.data32S.subarray(i,i+4);
      let angle=Math.atan2(y2-y1,x2-x1)*180/Math.PI;
      if(angle>90) angle-=180; if(angle< -90) angle+=180;
      if(Math.abs(angle)<=8) angles.push(angle);
    }
    if(angles.length<3) return {image,angle:0};
    const median=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)];
    const angle=median(angles);
    if(Math.abs(angle)<.6||median(angles.map(a=>Math.abs(a-angle)))>1.5) return {image,angle:0};
    const radians=angle*Math.PI/180, cos=Math.abs(Math.cos(radians)),sin=Math.abs(Math.sin(radians));
    const width=Math.floor(image.height*sin+image.width*cos),height=Math.floor(image.height*cos+image.width*sin);
    const transform=cv.getRotationMatrix2D(new cv.Point(image.width/2,image.height/2),angle,1); allocated.push(transform);
    transform.data64F[2]+=(width-image.width)/2; transform.data64F[5]+=(height-image.height)/2;
    const output=make();
    cv.warpAffine(rgb,output,transform,new cv.Size(width,height),cv.INTER_LINEAR,cv.BORDER_CONSTANT,new cv.Scalar(255,255,255,255));
    return {image:fromMat(output,3),angle:Math.round(angle*100)/100};
  } finally { for(const m of allocated.reverse()) m.delete(); }
}
export async function preprocess(image) {
  const ratio = Math.min(1, 2000 / Math.max(image.width, image.height));
  let input = image;
  if (ratio < 1) {
    const { data, info } = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
      .resize(Math.round(image.width * ratio), Math.round(image.height * ratio)).raw().toBuffer({ resolveWithObject: true });
    input = { data, width: info.width, height: info.height, channels: 3 };
  }
  const corrected=deskew(input);
  input=corrected.image;
  const allocated = []; const make = () => { const m = new cv.Mat(); allocated.push(m); return m; };
  let output, strength = 0, fraction = 0;
  try {
    const rgb = mat(input); allocated.push(rgb);
    const small = make(), background = make(), big = make(), delta = make(), gray = make(), blurred = make(), binary = make();
    const scale = Math.min(1, 480 / Math.max(input.width, input.height));
    cv.resize(rgb, small, new cv.Size(Math.max(1, Math.round(input.width * scale)), Math.max(1, Math.round(input.height * scale))), 0, 0, cv.INTER_AREA);
    let k = Math.min(21, small.rows, small.cols); if (k % 2 === 0) k--;
    if (k >= 3) cv.medianBlur(small, background, k); else small.copyTo(background);
    cv.resize(background, big, new cv.Size(input.width, input.height), 0, 0, cv.INTER_LINEAR);
    cv.absdiff(rgb, big, delta);
    const bytes = Buffer.alloc(input.width * input.height);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.max(delta.data[i * 3], delta.data[i * 3 + 1], delta.data[i * 3 + 2]);
    const contrast = cv.matFromArray(input.height, input.width, cv.CV_8UC1, bytes); allocated.push(contrast);
    cv.GaussianBlur(contrast, blurred, new cv.Size(3, 3), 0);
    const paper = make(); cv.bitwise_not(blurred, paper);
    let block = Math.min(35, input.width, input.height); if (block % 2 === 0) block--;
    if (block >= 3) cv.adaptiveThreshold(paper, binary, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, block, 8);
    else { paper.copyTo(binary); binary.data.fill(255); }
    const hist = new Uint32Array(256); for (const v of blurred.data) hist[v]++;
    let cumulative = 0; for (let i = 0; i < 256; i++) { cumulative += hist[i]; if (cumulative >= bytes.length * .95) { strength = i; break; } }
    let ink = 0; for (const v of binary.data) if (v === 0) ink++;
    fraction = ink / bytes.length; output = fromMat(binary);
  } finally { for (const m of allocated.reverse()) m.delete(); }
  const warnings = [];
  const lowRes = Math.min(input.width, input.height) < 300;
  if (lowRes) warnings.push('Low resolution may make small strokes difficult to separate.');
  if (strength < 12) warnings.push('Low contrast may hide handwriting.');
  if (fraction < .002) warnings.push('Very little foreground was detected.');
  if (fraction > .45) warnings.push('A large foreground area was detected.');
  const confidence = Math.max(0, .85 - (strength < 12 ? .3 : 0) - (fraction < .002 || fraction > .45 ? .3 : 0) - (lowRes ? .1 : 0));
  if (confidence < .65) warnings.push('Review the processed image and adjust segmentation manually.');
  const boxes = segment(output);
  if (boxes.length > 2000) warnings.push('Only the first 2,000 proposed boxes are shown. Adjust them manually.');
  return { image: output, bytes: await png(output), rotation_degrees: corrected.angle, confidence: Math.round(confidence * 100) / 100, warnings, boxes: boxes.slice(0, 2000) };
}
export function metrics(image, value) {
  let top = image.height, bottom = 0;
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    if (image.data[(y * image.width + x) * 4 + 3] >= 32) { top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  }
  if (bottom <= top) return null;
  const height = bottom - top, baseline = bottom - (/[gjpqy]/.test(value) ? height * .28 : 0);
  return { baseline_y: baseline, x_height_y: baseline - Math.max(1, height * (/[bdfhklt]/.test(value) ? .65 : .72)) };
}
