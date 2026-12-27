'use strict';
// Opaque RGB PNG carrying authenticated ciphertext. A trailing-byte carrier would break on a lossless re-encode.
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { LIMIT, FILE, hasHeader, PNG } = require('./codec.cjs');
const SIG=PNG.subarray(0,8);
const MAGIC=Buffer.from('QEC1');
const MAX_WIRE=LIMIT+2048;
const MAX_PNG=30*1024*1024;
const MAX_SIDE=2700;
const bad=()=>{throw new Error('cloud-modified');};

function chunk(tag,body) {
  const result=Buffer.alloc(12+body.length);
  result.writeUInt32BE(body.length);
  result.write(tag,4,'ascii');
  body.copy(result,8);
  result.writeUInt32BE(zlib.crc32(result.subarray(4,8+body.length)),8+body.length);
  return result;
}

function dimensions(size) {
  const width=Math.ceil(Math.sqrt(size/3));
  return [width,Math.ceil(size/(3*width))];
}

function toPNG(envelope) {
  if (!hasHeader(envelope,FILE) || envelope.length>MAX_WIRE) throw new Error('file-size');
  const [width,height]=dimensions(envelope.length+8);
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);
  header[8]=8;header[9]=2;
  const stride=width*3+1;
  const pixels=Buffer.alloc(height*stride);
  MAGIC.copy(pixels,1);
  pixels.writeUInt32BE(envelope.length,5);
  let offset=0;
  for (let y=0;y<height;y++) {
    const start=y*stride+1+(y===0?8:0);
    offset+=envelope.copy(pixels,start,offset,offset+(y+1)*stride-start);
  }
  // Ciphertext is incompressible. RFC 1950 stored blocks keep CPU usage and latency bounded.
  const data=zlib.deflateSync(pixels,{level:0});
  return Buffer.concat([SIG,chunk('IHDR',header),chunk('IDAT',data),chunk('IEND',Buffer.alloc(0))]);
}

function paeth(left,up,ul) {
  const p=left+up-ul,a=Math.abs(p-left),b=Math.abs(p-up),c=Math.abs(p-ul);
  return a<=b && a<=c ? left : (b<=c?up:ul);
}

function fromPNG(buf) {
  if (!Buffer.isBuffer(buf) || buf.length>MAX_PNG || !buf.subarray(0,8).equals(SIG)) bad();
  let pos=8,w,h,channels,end=false, count=0;
  const idat=[];
  while (pos+12<=buf.length && ++count<16384) {
    const len=buf.readUInt32BE(pos);
    if (len>buf.length-pos-12) bad();
    const type=buf.toString('latin1',pos+4,pos+8);
    const part=buf.subarray(pos+8,pos+8+len);
    if (zlib.crc32(buf.subarray(pos+4,pos+8+len))!==buf.readUInt32BE(pos+8+len)) bad();
    pos+=len+12;
    if (type==='IHDR') {
      if (count!==1 || len!==13 || part[8]!==8 || ![2,6].includes(part[9]) || part[10]||part[11]||part[12]) bad();
      w=part.readUInt32BE();h=part.readUInt32BE(4);channels=part[9]===2?3:4;
      if (!w||!h||w>MAX_SIDE||h>MAX_SIDE || w*h*3>MAX_WIRE+MAX_SIDE*3+8) bad();
    } else if (!w) bad();
    else if (type==='IDAT') idat.push(part);
    else if (type==='IEND') {if (len) bad();end=true;break;}
  }
  if (!end || !idat.length) bad();
  const stride=w*channels+1;
  let rows;
  try {rows=zlib.inflateSync(Buffer.concat(idat),{maxOutputLength:h*stride});} catch {bad();}
  if (rows.length!==h*stride) bad();
  const rgb=Buffer.alloc(w*h*3);
  let i=0;
  for (let y=0;y<h;y++) {
    const row=y*stride, filter=rows[row];
    if (filter>4) bad();
    for (let x=0;x<stride-1;x++) {
      const p=row+1+x;
      if (filter) {
        const l=x>=channels?rows[p-channels]:0;
        const u=y?rows[p-stride]:0;
        const d=y && x>=channels?rows[p-stride-channels]:0;
        rows[p]+=(filter===1?l:filter===2?u:filter===3?(l+u)>>1:paeth(l,u,d));
      }
      if (channels===3 || x%channels!==3) rgb[i++]=rows[p];
      else if (rows[p]!==255) bad();
    }
  }
  if (rgb.length<8 || !rgb.subarray(0,4).equals(MAGIC)) bad();
  const n=rgb.readUInt32BE(4);
  const [width,height]=dimensions(n+8);
  if (n>MAX_WIRE || n+8>rgb.length || w!==width || h!==height) bad();
  const result=rgb.subarray(8,n+8);
  if (!hasHeader(result,FILE)) bad();
  return result;
}

function cdn(raw) {
  if (typeof raw!=='string' || raw.length>4096 || !/^https:\/\/(?:p\.qlogo\.cn|p\.qpic\.cn)\//i.test(raw)) throw new Error('cloud-url');
  const u=new URL(raw);
  if (!['p.qlogo.cn','p.qpic.cn'].includes(u.hostname) || u.protocol!=='https:' ||
      u.port || u.username || u.password || u.hash || u.pathname.length<2) throw new Error('cloud-url');
  return u.href;
}

async function fetchPNG(raw,fetchFn=globalThis.fetch) {
  const url=cdn(raw);
  const stop=new AbortController();
  const timer=setTimeout(()=>stop.abort(),30000);
  try {
    const r=await fetchFn(url,{redirect:'error',signal:stop.signal,credentials:'omit',
      headers:{Accept:'image/png,application/octet-stream','Accept-Encoding':'identity'}});
    if (r.status!==200 || r.redirected || !r.body) throw new Error('cloud-download');
    if (Number(r.headers.get('content-length'))>MAX_PNG) throw new Error('cloud-size');
    let total=0;
    const chunks=[];
    for await (const part of r.body) {
      total+=part.byteLength;
      if (total>MAX_PNG) throw new Error('cloud-size');
      chunks.push(part);
    }
    return Buffer.concat(chunks,total);
  } catch(e) {
    if (e.message==='cloud-size') throw e;
    throw new Error('cloud-download');
  } finally {clearTimeout(timer);stop.abort();}
}

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');

async function uploadVerified(envelope,upload,fetchFn) {
  const png=toPNG(envelope);
  if (png.length>MAX_PNG) throw new Error('cloud-size');
  const raw=await upload(png);
  const url=cdn(raw);
  const body=fromPNG(await fetchPNG(url,fetchFn));
  if (!body.equals(envelope)) bad();
  return {url,digest:sha256(body)};
}

async function downloadVerified(card,fetchFn) {
  const bytes=fromPNG(await fetchPNG(card.url,fetchFn));
  if (sha256(bytes)!==card.digest) bad();
  return bytes;
}

module.exports={toPNG,fromPNG,cdn,fetchPNG,uploadVerified,downloadVerified,MAX_PNG};
