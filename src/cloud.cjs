'use strict';
const { randomUUID }=require('node:crypto');
const wire=require('./codec.cjs');
const carrier=require('./carrier.cjs');
const { transformed, SEND }=require('./outgoing.cjs');
const NS='qwqnt-encrypt-chat:';

// The synchronous interceptor blocks the original request. Only an entirely protected replacement
// may re-enter QQ, with the original callback and peer, after a successful CDN round trip.
function createCloud({ipcMain,store,media,resolveSender,blocked,fetchFn,timeout=100000,exiting=()=>false}) {
  const waiting=new Map();
  let pending=0, tail=Promise.resolve();
  function request(wc,kind,body) {
    return new Promise((resolve,reject)=>{
      const token=randomUUID();
      const finish=(error,data)=>{
        if (!waiting.delete(token)) return;
        clearTimeout(timer);
        wc.removeListener('destroyed',closed);
        if (error) reject(new Error(error)); else resolve(data);
      };
      const closed=()=>finish('cloud-closed');
      const timer=setTimeout(()=>finish('cloud-timeout'),timeout);
      waiting.set(token,{wc,kind,finish});
      wc.once('destroyed',closed);
      try {wc.send(NS+kind,token,body);} catch {closed();}
    });
  }
  ipcMain.on(NS+'result',(event,token,data)=>{
    const job=waiting.get(token);
    if (!job || event.sender!==job.wc) return;
    if (job.kind==='import-image') {
      job.finish(typeof data?.newPath==='string' && typeof data?.md5==='string' ? null : 'image-cache',data);
      return;
    }
    const valid=job.kind==='upload'?typeof data==='string':data===true;
    job.finish(valid?null:(job.kind==='upload'?'cloud-upload':'cloud-closed'),data);
  });

  async function run(call) {
    const {event,channel,head,packet,payload,cfg}=call;
    const cloudFiles=cfg.attachmentMode==='qlogo' && payload.msgElements.some(row=>Number(row?.elementType)===3);
    const wc=resolveSender(event,channel);
    if (!wc || wc.isDestroyed() || channel!=='RM_IPCFROM_RENDERER'+wc.id || packet.cmdName!==SEND ||
        !head?.callbackId || !payload.peer?.peerUid || !Array.isArray(packet.payload)) throw new Error('bad-message');
    const peer=String(payload.peer.peerUid);
    const key=wire.keyFor(cfg,peer);
    const current=()=>!exiting() && !wc.isDestroyed() && cfg===store.read() && cfg.activeEC;
    if (!current()) throw new Error('cloud-changed');
    const rows=payload.msgElements.map(row=>cloudFiles && Number(row?.elementType)===3?null:
      transformed({...payload,msgElements:[row]},cfg,media)[0]);
    // This path runs in both file modes. QQ requires every encrypted picture in its own cache.
    for (const row of rows) {
      if (Number(row?.elementType)!==2 || media.isStaged(row.picElement,peer)) continue;
      if (!current()) throw new Error('cloud-changed');
      const pic=row.picElement;
      const result=await request(wc,'import-image',{id:wc.id,path:pic.sourcePath,subType:pic.picSubType});
      if (!current()) throw new Error('cloud-changed');
      row.picElement=media.finishImage(pic,result,peer);
    }
    if (cloudFiles) {
      wc.send(NS+'progress','正在上传加密附件并校验回读…');
      for (let i=0;i<rows.length;i++) {
        if (rows[i]!==null) continue;
        if (!current()) throw new Error('cloud-changed');
        const file=media.cloudFile(payload.msgElements[i].fileElement,key);
        const {url,digest}=await carrier.uploadVerified(file.envelope,png=>request(wc,'upload',new Uint8Array(png)),fetchFn);
        const card={type:'ec-encrypted-file',transport:'qlogo-v1',fileName:file.name,
          fileSize:file.size,fileUrl:url,digest};
        const content=wire.encryptText(JSON.stringify(card),key,cfg.currentStyleName);
        rows[i]={elementType:1,elementId:'',textElement:{content,atType:0,atUid:'',atTinyId:'',atNtUid:''}};
      }
    }
    if (!current()) throw new Error('cloud-changed');
    const outgoing={...packet,payload:[{...payload,msgElements:rows},...packet.payload.slice(1)]};
    await request(wc,'dispatch',{channel,head,packet:outgoing});
    if (cloudFiles) wc.send(NS+'progress','加密附件已校验，已交给 QQ 发送');
  }

  return call=>{
    const rows=call.payload?.msgElements;
    const peer=call.payload?.peer?.peerUid;
    if (!Array.isArray(rows) || !rows.some(row=>
      (Number(row?.elementType)===3 && call.cfg.attachmentMode==='qlogo') ||
      (Number(row?.elementType)===2 && !media.isStaged(row.picElement,peer))
    )) return false;
    if (pending>=16) throw new Error('cloud-busy');
    // Serialise preparation without returning a Promise to the synchronous IPC hook.
    pending++;
    tail=tail.then(()=>run(call)).catch(error=>{
      try {blocked(call.event,call.channel,call.head,error.message);} catch { /* never resend on error */ }
    }).finally(()=>{ pending--; });
    return true;
  };
}

module.exports={createCloud};
