'use strict';
// Only authenticated picture bytes go on disk. File names contain no paths, UIDs or chat keys.
const fs=require('node:fs');
const io=fs.promises;
const path=require('node:path');
const {createHmac,randomUUID}=require('node:crypto');
const {setImmediate:yieldIO}=require('node:timers/promises');
const wire=require('./codec.cjs');

const WEEK=7*86400000;
const extensions={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','image/bmp':'bmp','image/avif':'avif'};
const owned=/^qec-([sw])-([a-f0-9]{64})-([a-f0-9]{64})\.(png|jpg|gif|webp|bmp|avif)$/;
const partial=/^qec-[a-f0-9-]{36}\.tmp$/;
const stamp=stat=>[stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
async function signature(key,id,data) {
  const mac=createHmac('sha256',key).update('qec-preview-v1\0').update(id);
  const step=1024*1024;
  for (let i=0;i<data.length;i+=step) {
    if (i) await yieldIO();
    mac.update(data.subarray(i,i+step));
  }
  return mac.digest('hex');
}

// For large files QwQNT can stream from storage directly, without cloning an entire
// picture through Electron IPC. Small previews can use the renderer's bounded hot cache.
function reference(entry,urlFor,viewer) {
  if (entry?.mime && viewer) return {cacheFile:entry.file,mime:entry.mime,fileSize:entry.size};
  if (!entry?.mime || !urlFor || entry.size<512*1024) return null;
  try {
    const cacheUrl=urlFor(entry.file);
    if (cacheUrl.startsWith('storage://')) return {cacheUrl,mime:entry.mime};
  } catch { /* Fall back to the original byte transport. */ }
  return null;
}

function createImageCache(dataPath,{maxBytes=256*1024*1024,maxFiles=512}={}) {
  const root=path.resolve(dataPath), dir=path.join(root,'decryptedImgs');
  const entries=new Map(), pending=new Map(), verifiedSources=new Set();
  const anonymous=randomUUID();
  let mode='off', generation=0, used=0;
  let writes=Promise.resolve(), ready=writes;

  // Serialize eviction and publication, while keeping image reads asynchronous and independent.
  function schedule(fn) {
    const work=writes.then(fn);
    writes=work.catch(()=>{});
    return work;
  }
  async function directory(create=false) {
    for (const p of [root,dir]) {
      if (create) await io.mkdir(p,{recursive:true,mode:0o700});
      let stat;
      try {stat=await io.lstat(p);}
      catch (e) {if (e.code==='ENOENT') return false; throw e;}
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('unsafe-cache');
    }
    return true;
  }
  async function remove(entry) {
    try {await io.unlink(entry.file);}
    catch(e) {if (e.code!=='ENOENT') throw e;}
    if (entries.get(entry.id)===entry) {
      entries.delete(entry.id);
      used-=entry.size;
    }
  }
  async function trim(extra=0) {
    for (const entry of entries.values()) {
      if (Date.now()-entry.time>WEEK) await remove(entry);
    }
    while (entries.size+(extra?1:0)>maxFiles || used+extra>maxBytes) {
      await remove(entries.values().next().value);
    }
  }
  function configure(nextMode, purge=false) {
    mode=nextMode;
    generation++;
    pending.clear();
    verifiedSources.clear();
    const work=schedule(async()=>{
      entries.clear();
      used=0;
      if (!await directory()) return;
      const kept=[];
      let failed=false;
      for (const item of await io.readdir(dir,{withFileTypes:true})) {
        if (!item.isFile()) continue;
        const match=owned.exec(item.name);
        if (!match && !partial.test(item.name)) continue;
        const file=path.join(dir,item.name);
        try {
          if (!match || purge || nextMode!=='week' || match[1]!=='w') {
            await io.unlink(file);
            continue;
          }
          const stat=await io.lstat(file);
          if (!stat.isFile()) continue;
          // Filesystem timestamps have sub-millisecond precision, Date.now() is integral.
          const age=Date.now()-Math.floor(stat.mtimeMs);
          if (stat.size>wire.IMAGE_LIMIT || age < -1000 || age>WEEK) {
            await io.unlink(file);
            continue;
          }
          kept.push({file,id:match[2],tag:match[3],time:Math.min(Date.now(),stat.mtimeMs),size:stat.size});
        } catch(e) {if (e.code!=='ENOENT') failed=true;}
      }
      for (const entry of kept.sort((a,b)=>a.time-b.time)) {
        if (entries.has(entry.id)) await remove(entries.get(entry.id));
        entries.set(entry.id,entry);
        used+=entry.size;
      }
      await trim();
      if (failed) throw new Error('cache-clear');
    });
    ready=work.catch(()=>{});
    return work;
  }
  async function read(entry,key,urlFor,viewer) {
    if (!entry || Date.now()-entry.time>WEEK || !await directory()) return null;
    const stat=await io.lstat(entry.file);
    if (!stat.isFile() || stat.size!==entry.size) return null;
    let result=entry.verified===stamp(stat) && reference(entry,urlFor,viewer);
    if (!result) {
      const bytes=await io.readFile(entry.file);
      // Re-validate after a restart or any change to the cached file.
      if (bytes.length!==entry.size || await signature(key,entry.id,bytes)!==entry.tag) return null;
      entry.mime=wire.imageType(bytes);
      entry.verified=stamp(stat);
      result=reference(entry,urlFor,viewer) || bytes;
    }
    if (entries.get(entry.id)===entry) {
      entries.delete(entry.id);
      entries.set(entry.id,entry);
    }
    return result;
  }
  async function save(ticket,id,key,bytes,persistent) {
    const mime=wire.imageType(bytes), ext=extensions[mime];
    if (!ext || bytes.length>maxBytes || bytes.length>wire.IMAGE_LIMIT || ticket!==generation) return;
    if (!await directory(true)) return;
    if (entries.has(id)) await remove(entries.get(id));
    await trim(bytes.length);
    if (ticket!==generation) return;
    const tag=await signature(key,id,bytes);
    if (ticket!==generation) return;
    const file=path.join(dir,'qec-'+(persistent?'w':'s')+'-'+id+'-'+tag+'.'+ext);
    const tmp=path.join(dir,'qec-'+randomUUID()+'.tmp');
    try {
      await io.writeFile(tmp,bytes,{flag:'wx',mode:0o600});
      if (ticket!==generation) return;
      await io.rename(tmp,file);
      if (ticket!==generation) {await io.unlink(file);return;}
      const stat=await io.lstat(file);
      const entry={file,id,tag,mime,time:Date.now(),size:bytes.length,verified:stamp(stat)};
      entries.set(id,entry);
      used+=bytes.length;
      return entry;
    } finally {await io.unlink(tmp).catch(()=>{});}
  }

  function forAccount(uid,urlFor,{viewer=false,existingOnly=false}={}) {
    const ticket=generation;
    return async (source,stat,peer,key,decrypt)=>{
      if (ticket!==generation) return null;
      if (!peer) return viewer?null:decrypt();
      const identity=JSON.stringify([uid||anonymous,peer,source,stamp(stat)]);
      const id=createHmac('sha256',key).update('qec-source-v1\0').update(identity).digest('hex');
      if (mode==='off') {
        // Keep only a bounded set of verified source identities. The QQ viewer
        // will decrypt the original carrier in its own renderer without a disk copy.
        const carrier=()=>({carrierFile:source,fileSize:stat.size});
        if (viewer && verifiedSources.has(id)) return carrier();
        if (existingOnly) return null;
        const bytes=await decrypt();
        if (ticket!==generation) return null;
        if (wire.imageType(bytes)) {
          verifiedSources.add(id);
          if (verifiedSources.size>512) verifiedSources.delete(verifiedSources.values().next().value);
          if (viewer) return carrier();
        }
        return viewer?null:bytes;
      }
      const requestId=(viewer?(existingOnly?'existing:':'viewer:'):urlFor?'url:':'bytes:')+id;
      if (pending.has(requestId)) return pending.get(requestId);
      const work=(async()=>{
        await ready;
        if (ticket!==generation) return null;
        const hit=await read(entries.get(id),key,urlFor,viewer).catch(()=>null);
        if (ticket!==generation) return null;
        if (hit) return hit;
        if (existingOnly) return null;
        const bytes=await decrypt();
        if (!bytes || ticket!==generation) return null;
        // A full disk, unavailable directory or failed write must not prevent viewing.
        const entry=await schedule(()=>save(ticket,id,key,bytes,mode==='week' && !!uid)).catch(()=>null);
        return ticket===generation ? reference(entry,urlFor,viewer) || (viewer?null:bytes) : null;
      })().finally(()=>{if (pending.get(requestId)===work) pending.delete(requestId);});
      pending.set(requestId,work);
      return work;
    };
  }
  function shutdown() {
    generation++;
    pending.clear();
    verifiedSources.clear();
    // Electron will not wait for asynchronous quit listeners. Retry leftovers on next start.
    try {
      if (!fs.lstatSync(root).isDirectory() || !fs.lstatSync(dir).isDirectory()) return;
      for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
        if (!item.isFile()) continue;
        const match=owned.exec(item.name);
        if (!partial.test(item.name) && (!match || (mode==='week' && match[1]==='w'))) continue;
        try {fs.unlinkSync(path.join(dir,item.name));} catch { /* in use */ }
      }
    } catch { /* cache does not exist or cannot be accessed */ }
  }
  return {configure,forAccount,clear:()=>configure(mode,true),shutdown};
}
module.exports={createImageCache};
