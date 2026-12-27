'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const base='qwqnt-encrypt-chat:';
const invoke=(name,...args)=>ipcRenderer.invoke(base+name,...args).then(reply=>{
  if (reply?.error) throw new Error(reply.error);
  return reply?.value;
});
const watch=(name,fn)=>{
  const handler=(_event,data)=>fn(data);
  ipcRenderer.on(base+name,handler);
  return ()=>ipcRenderer.removeListener(base+name,handler);
};
contextBridge.exposeInMainWorld('qwqntEncryptChat',{
  state:()=>invoke('state'),
  settings:()=>invoke('settings'),
  defaultKey:revision=>invoke('defaultKey',revision),
  independentKeys:(revision,ids)=>invoke('independentKeys',revision,ids),
  save:(patch,revision)=>invoke('save',patch,revision),
  clearCache:()=>invoke('clearCache'),
  importSettings:()=>invoke('import'),
  toggle:()=>invoke('toggle'),
  text:(text,peer)=>invoke('text',text,peer),
  image:(source,peer,bytesOnly=false)=>invoke('image',source,peer,bytesOnly===true),
  openImages:async (items,index,peer,keyRev)=>{
    const job=await invoke('viewer',items,index,peer,keyRev);
    if (!Number.isSafeInteger(job?.id) || job.id<=0 || !job.payload?.mediaList?.length) return false;
    // A fixed QQ command with a fresh, main-process-verified gallery. No generic IPC bridge.
    ipcRenderer.send('RM_IPCFROM_RENDERER'+job.id,
      {peerId:job.id,type:'request',eventName:'BusinessApi',callbackId:job.payload.mediaViewerOpenId},
      {cmdName:'openMediaViewer',cmdType:'invoke',payload:[job.payload]});
    return true;
  },
  openFile:(peer,legacyName)=>invoke('openFile',peer,legacyName),
  onChange:fn=>watch('state',fn),
  onClearCache:fn=>watch('clear-cache',fn),
  onError:fn=>watch('error',fn),
  onProgress:fn=>watch('progress',fn),
  saveCloud:(text,peer)=>invoke('saveCloud',text,peer)
});

// Import the already encrypted GIF through QQ's own image pipeline. Only a
// main-process request can trigger this operation; no renderer API is exported.
ipcRenderer.on(base+'import-image',(_event,token,job)=>{
  const id=job?.id;
  if (!Number.isSafeInteger(id) || id<=0 || typeof token!=='string' || !/\.gif$/i.test(job?.path||'')) {
    ipcRenderer.send(base+'result',token,false);
    return;
  }
  const channels=new Set(['RM_IPCFROM_MAIN'+id,'RM_IPCFROM_MAIN2']);
  let timer,finished=false;
  function done(value) {
    if(finished) return;
    finished=true;
    clearTimeout(timer);
    for(const channel of channels) ipcRenderer.removeListener(channel,reply);
    const ok=typeof value?.newPath==='string' && typeof value?.md5==='string';
    ipcRenderer.send(base+'result',token,ok?{newPath:value.newPath,md5:value.md5}:false);
  }
  function reply(_e,meta,result,_pad,nested) {
    if(meta?.callbackId===token) done(result);
    else if(nested?.[0]?.callbackId===token) done(nested[1]);
  }
  try {
    for(const channel of channels) ipcRenderer.on(channel,reply);
    timer=setTimeout(()=>done(null),20000);
    ipcRenderer.send('RM_IPCFROM_RENDERER'+id,
      {peerId:String(id),callbackId:token,type:'request',eventName:'ntApi'},
      {cmdName:'nodeIKernelMsgService/copyFileWithDelExifInfo',cmdType:'invoke',
        payload:[{sourcePath:job.path,elementSubType:job.subType===1?1:0},null]});
  } catch { done(null); }
});

// Reuse QLogo-Img's existing, authenticated upload path. Never pass the original name, source or key.
ipcRenderer.on(base+'upload',async (_event,token,bytes)=>{
  let answer=false;
  try {
    const r=await ipcRenderer.invoke('qimg-bed:upload-bytes',{bytes,name:'encrypted.png'});
    if (r?.ok && typeof r.url==='string') answer=r.url;
  } catch { /* Missing optional dependency or rejected upload. */ }
  ipcRenderer.send(base+'result',token,answer);
});
ipcRenderer.on(base+'dispatch',(_event,token,{channel,head,packet})=>{
  let ok=false;
  try {
    if (/^RM_IPCFROM_RENDERER\d+$/.test(channel) && packet?.cmdName==='nodeIKernelMsgService/sendMsg') {
      ipcRenderer.send(channel,head,packet);
      ok=true;
    }
  } finally {ipcRenderer.send(base+'result',token,ok);}
});
