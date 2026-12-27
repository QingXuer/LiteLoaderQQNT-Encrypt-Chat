'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const wire = require('./codec.cjs');
const { defaults } = require('./settings.cjs');

function localPath(value) {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\0\r\n]/.test(value)) return '';
  let p = value;
  if (/^(appimg|file|local):\/\//i.test(p)) {
    try { p = decodeURIComponent(p.replace(/^(appimg|file|local):\/\//i, '').split(/[?#]/)[0]); }
    catch { return ''; }
  }
  if (process.platform === 'win32') {
    p = p.replace(/^\/(?=[A-Za-z]:[\\/])/, '');
    if (!/^[A-Za-z]:[\\/]/.test(p) || p.slice(2).includes(':')) return '';
  }
  if (!path.isAbsolute(p) || /^[\\/]{2}/.test(p)) return '';
  return path.normalize(p);
}

function read(source, limit) {
  const p=localPath(source);
  if (!p) throw new Error('bad-source');
  const stat=fs.lstatSync(p);
  if (!stat.isFile() || stat.size>limit) throw new Error('file-size');
  const bytes=fs.readFileSync(p);
  if (bytes.length>limit) throw new Error('file-size');
  return bytes;
}

function createAttachments(dataPath) {
  const dir = path.resolve(dataPath,'outbox');
  const ours = /^([0-9a-f]{32}\.gif|[0-9a-f-]{36}\.ec)$/;
  const paths = new Map();
  const ordinary = new Map();
  const staged = new Map();
  const isQQPic = p => /[\\/]nt_qq[\\/](?:nt_data[\\/])?Pic[\\/]/i.test(p);
  function isStaged(pic, peer) {
    const value=staged.get(localPath(pic?.sourcePath));
    return !!value && value.peer===String(peer) && value.id===pic?.md5HexStr;
  }
  function remember(peer, source) {
    const p=localPath(source);
    if (!p || !peer) return;
    if (!/\.gif$/i.test(p)) {
      if (isQQPic(p) && /[\\/]Ori[\\/]/i.test(p) && /\.(?:png|jpe?g|webp|bmp|avif)$/i.test(p)) {
        ordinary.set(p,String(peer));
        if (ordinary.size>2048) ordinary.delete(ordinary.keys().next().value);
      }
      return;
    }
    paths.set(p,String(peer));
    if (paths.size>2048) paths.delete(paths.keys().next().value);
  }
  // A neighboring ordinary image is eligible only when QQ supplied the original
  // for this peer. Never turn an arbitrary renderer path into a file-open request.
  async function neighbor(source,peer) {
    const p=localPath(source);
    if (!peer || ordinary.get(p)!==peer) return null;
    const real=localPath(await fs.promises.realpath(p));
    if (!real || real!==p || !isQQPic(real)) return null;
    const fd=await fs.promises.open(real,'r');
    try {
      const stat=await fd.stat();
      if (!stat.isFile() || stat.size>wire.IMAGE_LIMIT) return null;
      const header=Buffer.alloc(16);
      if ((await fd.read(header,0,header.length,0)).bytesRead!==header.length) return null;
      const mime=wire.imageType(header);
      if (!mime || mime==='image/gif' || ordinary.get(p)!==peer) return null;
      return {originalFile:real,fileSize:stat.size};
    } finally {await fd.close();}
  }
  function clean() {
    // Only expired, generated ciphertext owned by this plugin can be removed.
    if (!fs.existsSync(dir) || fs.lstatSync(dir).isSymbolicLink()) return;
    for (const name of fs.readdirSync(dir)) {
      if (!ours.test(name)) continue;
      const p=path.join(dir,name);
      try {
        const s=fs.lstatSync(p);
        if (s.isFile() && Date.now()-s.mtimeMs > 7*86400000) fs.unlinkSync(p);
      } catch { /* May still be in use. */ }
    }
  }
  function persist(file, ciphertext) {
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    if (fs.lstatSync(dir).isSymbolicLink() || !ours.test(file)) throw new Error('bad-cache');
    const p=path.join(dir,file);
    fs.writeFileSync(p,ciphertext,{mode:0o600,flag:'wx'});
    return p;
  }
  function forImage(pic, key, peer, summary=defaults.imageSummary) {
    const plain=read(pic?.sourcePath,wire.IMAGE_LIMIT+128);
    if (wire.hasHeader(plain,wire.GIF) && wire.imageType(wire.decryptImage(plain,key))) {
      if (isStaged(pic,peer)) {
        if (plain.length!==Number(pic.fileSize) || createHash('md5').update(plain).digest('hex')!==pic.md5HexStr) {
          throw new Error('image-cache');
        }
        return imageMeta(pic,localPath(pic.sourcePath),pic.md5HexStr,plain.length,summary);
      }
      return imageMeta(pic,localPath(pic.sourcePath),createHash('md5').update(plain).digest('hex'),plain.length,summary);
    }
    if (isStaged(pic,peer)) throw new Error('image-cache');
    if (plain.length>wire.IMAGE_LIMIT || !wire.imageType(plain)) throw new Error('bad-image');
    const out=wire.encryptImage(plain,key);
    const md5=createHash('md5').update(out).digest('hex'); // QQ media identifier, not authentication.
    const name=md5+'.gif';
    const sourcePath=persist(name,out);
    remember(peer,sourcePath);
    return imageMeta(pic,sourcePath,md5,out.length,summary);
  }
  function imageMeta(pic, sourcePath, md5, size, summary) {
    // Build a fresh element. Never forward the original thumbnail, CDN references or metadata.
    return {
      md5HexStr:md5, sourcePath, fileName:md5+'.gif', fileSize:String(size),
      picWidth:1, picHeight:1, thumbPath:null, thumbFileSize:0, picType:2000,
      picSubType:Number(pic.picSubType)===1?1:0, original:true, fileUuid:'', fileSubId:'', summary
    };
  }
  function finishImage(pic, info, peer) {
    // QQ resolves the upload against its own account's Ori directory. An outbox path
    // alone causes "文件被更改". Only use the location returned by the native import.
    const p=localPath(info?.newPath), md5=String(info?.md5||'').toLowerCase();
    if (!p || !isQQPic(p) || !/[\\/]Ori[\\/]/i.test(p) || !/^[0-9a-f]{32}$/.test(md5)
        || md5!==pic.md5HexStr || path.basename(p).toLowerCase()!==md5+'.gif') throw new Error('image-cache');
    let imported;
    try { imported=read(p,wire.IMAGE_LIMIT+128); } catch { throw new Error('image-cache'); }
    if (imported.length!==Number(pic.fileSize) || !wire.hasHeader(imported,wire.GIF)
        || createHash('md5').update(imported).digest('hex')!==md5
        || !imported.equals(read(pic.sourcePath,wire.IMAGE_LIMIT+128))) throw new Error('image-cache');
    remember(peer,p);
    staged.set(p,{id:md5,peer:String(peer)});
    if (staged.size>512) staged.delete(staged.keys().next().value);
    return imageMeta(pic,p,md5,imported.length,pic.summary);
  }
  function cloudFile(file,key) {
    const p=localPath(file?.filePath);
    const plain=read(p,wire.LIMIT);
    const name=wire.fileName(file.fileName || path.basename(p));
    return {name,size:plain.length,envelope:wire.encryptFile(plain,name,key)};
  }
  function forFile(file, key) {
    const p=localPath(file?.filePath);
    const plain=read(p,wire.LIMIT+2048);
    if (wire.hasHeader(plain,wire.FILE) && wire.decryptFile(plain,key)) return file;
    const out=wire.encryptFile(plain,file.fileName || path.basename(p),key);
    const name=randomUUID()+'.ec';
    const filePath=persist(name,out);
    const md5=createHash('md5').update(out).digest('hex');
    return {
      ...file, fileName:name, filePath, fileSize:String(out.length), fileMd5:md5,
      md5HexStr:md5, fileUuid:'', fileSubId:'', fileHash:'', fileUrl:'', thumbPath:new Map()
    };
  }
  async function image(source, peer, config,lookup,viewer=false) {
    const normalized=localPath(source);
    if (!normalized || !/\.gif$/i.test(normalized)) return null;
    // QQ's thumbnail is often just the carrier. Only consult its local original.
    const original=normalized.replace(/([\\/])Thumb([\\/])/i,'$1Ori$2').replace(/_\d+\.gif$/i,'.gif');
    const candidates=new Set([original,normalized]);
    // Older failed sends can reference a missing Ori file while the local ciphertext
    // still exists. Keep it clearly marked as local; this never retries a send.
    const stored=path.basename(original).toLowerCase();
    for (const p of candidates) {
      try {
        const target=await fs.promises.realpath(p);
        const local=localPath(target);
        if (!local || !/\.gif$/i.test(local)) continue;
        const owner=paths.get(p) || paths.get(local);
        const known=owner || path.dirname(local)===dir;
        if (!known && !isQQPic(local)) continue;
        if (owner && peer && owner!==peer) continue;
        const fileStat=await fs.promises.stat(local);
        if (!fileStat.isFile() || fileStat.size<wire.GIF.length+32 || fileStat.size>wire.IMAGE_LIMIT+128) continue;
        const key=wire.keyFor(config,owner||peer);
        const decrypt=async()=>{
          const fd=await fs.promises.open(local,'r');
          try {
            const bytes=await wire.decryptPreview(fd,fileStat.size,key);
            if (!bytes) return null;
            const end=await fd.stat();
            if (end.size!==fileStat.size || end.mtimeMs!==fileStat.mtimeMs || end.ino!==fileStat.ino) return null;
            return bytes;
          } finally {await fd.close();}
        };
        const localOnly=path.dirname(local)===dir && isQQPic(original);
        if (viewer && (localOnly || !lookup)) continue;
        const plain=lookup && !localOnly ? await lookup(local,fileStat,owner||peer,key,decrypt) : await decrypt();
        if (viewer) {
          if (plain?.cacheFile || plain?.carrierFile) return plain;
          continue;
        }
        const mime=plain?.cacheUrl?plain.mime:wire.imageType(plain);
        if (mime) {
          remember(owner||peer,p);
          if (plain.cacheUrl) return plain;
          // Only share a dedicated ArrayBuffer. A pooled Buffer may contain unrelated data.
          const bytes=plain.byteLength===plain.buffer.byteLength?new Uint8Array(plain.buffer):new Uint8Array(plain);
          // A generic file name can be reused for different images. Recheck those files
          // against disk metadata instead of retaining them in the renderer by path.
          const cacheable=/^[a-f0-9]{32}\.gif$/i.test(path.basename(local));
          return {bytes,mime,localOnly,cacheable};
        }
      } catch (e) {
        if (e.code==='ENOENT' && p===original && isQQPic(original) && /^[a-f0-9]{32}\.gif$/.test(stored)) {
          candidates.add(path.join(dir,stored));
        }
      }
    }
    return null;
  }
  function openFile(file, peer, config, fallbackName) {
    const buf=read(file,wire.LIMIT+2048);
    if (wire.hasHeader(buf,wire.FILE)) return wire.decryptFile(buf,wire.keyFor(config,peer));
    if (wire.hasHeader(buf,wire.PNG)) {
      // Old file bodies used the global key even when the JSON card used a per-chat key.
      const plain=wire.open(buf.subarray(wire.PNG.length),wire.keyFor(config,''));
      if (plain) return {name:wire.fileName(fallbackName), data:plain};
    }
    return null;
  }
  function changeSession() {
    paths.clear();
    ordinary.clear();
    staged.clear();
  }
  return {remember,neighbor,clean,changeSession,forImage,finishImage,isStaged,forFile,cloudFile,image,openFile};
}

module.exports={localPath,createAttachments};
