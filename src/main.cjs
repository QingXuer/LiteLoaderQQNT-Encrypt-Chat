'use strict';
const { ipcMain, dialog, safeStorage, webContents, BrowserWindow, app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const wire = require('./codec.cjs');
const { createSettings, canDecrypt } = require('./settings.cjs');
const { createAttachments } = require('./attachments.cjs');
const { createImageCache } = require('./image-cache.cjs');
const { viewerRequest } = require('./viewer.cjs');
const { createCloud } = require('./cloud.cjs');
const { downloadVerified } = require('./carrier.cjs');
const { intercept } = require('./outgoing.cjs');

const ID = 'qwqnt-encrypt-chat';
const errors = {
  'cloud-modified':'图床上的图片已被改写或无法验证。请改用 QQ 原生附件。',
  'cloud-upload':'图床上传失败。请检查 QLogo-Img，或选择 QQ 原生附件。',
  'cloud-download':'无法读回图床内容。请检查网络或改用 QQ 原生附件。',
  'cloud-url':'图床未返回受支持的腾讯 HTTPS 地址。',
  'cloud-size':'图床返回的内容过大，已中止。',
  'cloud-busy':'待发送的图片或附件过多，请稍后重试。',
  'cloud-closed':'聊天窗口已关闭或不可用，附件没有继续发送。',
  'cloud-timeout':'附件上传超时，请检查图床或改用 QQ 原生附件。',
  'cloud-changed':'处理期间设置发生变化，附件未发送。',
  'missing-key':'未配置当前会话的密钥。请在设置中填写密钥。',
  'empty-key':'默认密钥不能为空。',
  'unsupported':'含不支持加密的消息类型，未发送。',
  'bad-message':'消息结构暂不支持，未发送。',
  'bad-image':'不支持此图片格式，未发送。',
  'image-cache':'QQ 未能完整导入加密图片，已取消发送。请检查 QQ 图片缓存目录。',
  'bad-source':'无法读取本地附件，未发送。',
  'file-size':'附件过大或不可用。文件上限 20 MiB，图片上限 32 MiB。',
  'bad-key':'此文件不是加密附件，或与当前密钥不匹配。',
  'invalid-peer':'请检查群号或 UID，有重复项或缺少独立密钥。',
  'invalid-summary':'图片外显文本应为单行，最多 80 个字符。',
  'cache-clear':'部分图片缓存未能清理。请检查目录是否可写或文件是否被占用。',
  'store-locked':'无法打开密钥配置，已保护性暂停发送。请检查配置与系统密钥存储。',
  'unavailable':'系统密钥存储不可用，未保存密钥。',
  'conflict':'其他窗口已经更改配置，请重新载入后再试。',
  'bad-import':'请选择原版 Encrypt Chat 的 config.json。',
  'disable-first':'请先暂停加密发送，再导入配置。',
  'EEXIST':'目标已存在，请换一个文件名。'
};

function viewer(sender) {
  const url=new URL(sender.getURL());
  if (url.protocol!=='app:' || url.hostname!=='.' || url.pathname!=='/renderer/index.html') return '';
  if (/^#\/setting(?:\/|$|\?)/.test(url.hash)) return 'settings';
  if (/^#\/(?:main|chat|record|forward|image-viewer|imageViewer)(?:\/|$|\?)/.test(url.hash)) return 'chat';
  return '';
}

function install({framework}, ipc) {
  const store=createSettings(
    path.join(framework.paths.configs,ID,'config.json'),safeStorage,()=>app.isReady(),
    ()=>!!framework.plugins?.['qwqnt-qimg-bed']
  );
  Object.defineProperty(globalThis, Symbol.for(ID+'.enabled'), {
    configurable:true, value:()=>!!store.read().activeEC
  });
  const dataPath=path.join(framework.paths.data,ID);
  const media=createAttachments(dataPath);
  const cache=createImageCache(dataPath);
  const recipients=new Set();
  let ownUID='', cacheWarning='';
  try { media.clean(); } catch { /* cache cleanup must not disable message protection */ }
  async function configureCache(purge=false) {
    const cfg=store.read();
    try {
      await cache.configure(canDecrypt(cfg)?cfg.cacheMode:'off',purge);
      cacheWarning='';
    } catch {
      cacheWarning=errors['cache-clear'];
      broadcast('error',cacheWarning);
    }
  }
  if (app.isReady()) configureCache();
  else app.once('ready',()=>configureCache());
  function broadcast(name='state',value) {
    for (const wc of recipients) {
      try {
        if (wc.isDestroyed()) recipients.delete(wc);
        else if (viewer(wc)) wc.send(ID+':'+name,name==='state'?store.view():value);
      } catch { /* window closed while notifying */ }
    }
  }
  async function update(change) {
    const before=store.view();
    change();
    const after=store.view();
    const invalidate=before.keyRev!==after.keyRev || before.cacheMode!==after.cacheMode || before.autoDecrypt!==after.autoDecrypt;
    const cleanup=invalidate && configureCache(true);
    broadcast();
    if (cleanup) await cleanup;
    return after;
  }
  function listen(wc) {
    if (recipients.has(wc)) return;
    recipients.add(wc);
    wc.once('destroyed',()=>recipients.delete(wc));
  }
  function resolveSender(event,channel) {
    const id=String(channel).match(/^RM_IPCFROM_RENDERER(\d+)$/)?.[1];
    return event?.sender || (id && webContents.fromId(Number(id)));
  }
  function blocked(event,channel,head,reason) {
    const msg=errors[reason] || '加密失败，消息没有发送。';
    const id=String(channel).match(/^RM_IPCFROM_RENDERER(\d+)$/)?.[1];
    const from=resolveSender(event,channel);
    if (!from || from.isDestroyed()) return;
    from.send(ID+':error',msg);
    if (id && head?.callbackId && Number(id)===from.id) {
      from.send('RM_IPCFROM_MAIN'+id,{
        callbackId: head.callbackId, promiseStatue:'full', type:'response',
        eventName:head.eventName, peerId:head.peerId ?? id
      },{result:-1, errMsg:msg});
    }
  }
  let quitting=false;
  app.on('before-quit',()=>{quitting=true;cache.shutdown();});
  const queueCloud=createCloud({ipcMain, store, media, resolveSender, blocked, exiting:()=>quitting});
  ipc.interceptIpcReceive(intercept(store,media,blocked,queueCloud));
  ipc.onIpcSendEvents('nodeIKernelSessionListener/onSessionInitComplete',(_channel,_meta,body)=>{
    const uid=String(body?.payload?.uid || '');
    if (uid===ownUID) return;
    const switching=!!ownUID;
    ownUID=uid;
    store.changeSession();
    media.changeSession();
    configureCache(switching);
    broadcast();
  });
  // Associate known message image paths with the correct independent key, including viewer windows.
  ipc.onIpcSend((_channel,_meta,body)=>{
    const list=body?.payload?.msgList ?? body?.msgList;
    if (!Array.isArray(list) || !canDecrypt(store.read())) return;
    for (const record of list) {
      if (!Array.isArray(record?.elements)) continue;
      for (const e of record.elements) if (e?.picElement) media.remember(record.peerUid,e.picElement.sourcePath);
    }
  });

  const admin=()=>({...store.view(true),ownUID,cacheWarning});
  function method(name,scope,fn) {
    ipcMain.handle(ID+':'+name,async (event,...args)=>{
      try {
        const where=viewer(event.sender);
        if (!where || (scope && where!==scope)) return {error:'此窗口不可用'};
        if (event.senderFrame && event.sender.mainFrame && event.senderFrame!==event.sender.mainFrame) return {error:'仅主页面可用'};
        listen(event.sender);
        return {value:await fn(event.sender,...args)};
      } catch (e) {
        return {error:errors[e.message] || errors[e.code] || '操作失败，请检查配置、文件路径和访问权限。'};
      }
    });
  }
  method('state','',()=>store.view());
  method('settings','settings',admin);
  method('defaultKey','settings',(_wc,rev)=>store.defaultKey(rev));
  method('independentKeys','settings',(_wc,rev,ids)=>store.independentKeys(rev,ids));
  method('save','settings',async (_wc, patch,rev)=>{
    await update(()=>store.save(patch,rev));return admin();
  });
  method('clearCache','settings',async()=>{
    broadcast('clear-cache');
    try {await cache.clear();cacheWarning='';}
    catch {cacheWarning=errors['cache-clear'];throw new Error('cache-clear');}
    return true;
  });
  method('import','settings',async wc=>{
    const owner=BrowserWindow.fromWebContents(wc);
    const chosen=await dialog.showOpenDialog(owner,{title:'选择旧版 Encrypt Chat 配置',properties:['openFile'],filters:[{name:'配置文件',extensions:['json']}]});
    if (chosen.canceled || !chosen.filePaths.length) return null;
    const confirm=await dialog.showMessageBox(owner,{type:'question',buttons:['取消','导入'],defaultId:0,cancelId:0,
      message:'用所选文件替换当前密钥和样式？',detail:'原文件不会改动。导入后加密发送保持关闭。'});
    if (confirm.response!==1) return null;
    await update(()=>store.importFrom(chosen.filePaths[0]));return admin();
  });
  method('toggle','chat',()=>update(()=>store.toggle()));
  method('text','chat',(_wc,text,peer)=>{
    const cfg=store.read();
    if (!canDecrypt(cfg) || typeof text!=='string' || text.length>131072) return null;
    try {
      const plain=wire.decryptText(text,wire.keyFor(cfg,peer));
      if (plain===null) return null;
      const info=wire.oldFileInfo(plain);
      return info ? {file:info} : {text:plain};
    } catch {return null;}
  });
  method('image','chat',async (_wc,src,peer,bytesOnly)=>{
    const cfg=store.read();
    if (quitting || !canDecrypt(cfg)) return null;
    const {keyRev}=store.view();
    const urlFor=bytesOnly?null:framework.protocol?.pathToStorageUrl;
    const value=await media.image(src,peer,cfg,cache.forAccount(ownUID,urlFor));
    return canDecrypt(store.read()) && keyRev===store.view().keyRev ? value : null;
  });
  method('viewer','chat',async (wc,items,index,peer,keyRev)=>{
    const cfg=store.read();
    const current=()=>!quitting && !wc.isDestroyed() && viewer(wc)==='chat' && cfg===store.read() &&
      canDecrypt(cfg) && keyRev===store.view().keyRev;
    if (!current()) return null;
    const lookup=(src,id,existingOnly,ordinary)=>ordinary?media.neighbor(src,id):
      media.image(src,id,cfg,cache.forAccount(ownUID,null,{viewer:true,existingOnly}),true);
    const payload=await viewerRequest({items,index,peer,lookup,current});
    return payload && current()?{id:wc.id,payload}:null;
  });
  method('saveCloud','chat',async (wc,text,peer)=>{
    const cfg=store.read();
    if (!canDecrypt(cfg)) throw new Error('bad-key');
    const key=wire.keyFor(cfg,peer);
    const info=wire.oldFileInfo(wire.decryptText(text,key));
    if (!info?.cloud) throw new Error('bad-key');
    const owner=BrowserWindow.fromWebContents(wc);
    const dest=await dialog.showSaveDialog(owner,{title:'下载并解密图床附件',defaultPath:wire.fileName(info.name)});
    if (dest.canceled || !dest.filePath) return false;
    const file=wire.decryptFile(await downloadVerified(info),key);
    if (!file || file.name!==info.name || file.data.length!==info.size) throw new Error('bad-key');
    fs.writeFileSync(dest.filePath,file.data,{flag:'wx',mode:0o600});
    return true;
  });
  method('openFile','',async (wc,peer,legacyName)=>{
    const owner=BrowserWindow.fromWebContents(wc);
    const chosen=await dialog.showOpenDialog(owner,{title:'选择下载好的加密附件',properties:['openFile'],
      filters:[{name:'加密附件或旧版载体',extensions:['ec','png']},{name:'所有文件',extensions:['*']}]});
    if (chosen.canceled || !chosen.filePaths.length) return false;
    const file=media.openFile(chosen.filePaths[0],String(peer || ''),store.read(),wire.fileName(legacyName));
    if (!file) throw new Error('bad-key');
    const dest=await dialog.showSaveDialog(owner,{title:'另存解密后的文件',defaultPath:wire.fileName(file.name)});
    if (dest.canceled || !dest.filePath) return false;
    fs.writeFileSync(dest.filePath,file.data,{flag:'wx',mode:0o600});
    return true;
  });
}

module.exports.onLoad = function onLoad() {install(globalThis.qwqnt,globalThis.IpcInterceptor);};
