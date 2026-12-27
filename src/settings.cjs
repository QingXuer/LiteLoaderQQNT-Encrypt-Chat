'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const styles = require('./styles.cjs');

const defaults = Object.freeze({
  attachmentMode:'native', defaultDecrypt:true, activeEC:false, imageSummary:'[图片]', mainColor:'#3689ed', currentStyleName:'Neko',
  cacheMode:'session', isUseTag:true, isUseEnhanceArea:false, encryptionKey:'Sylphiette·Greyrat', independentKeyList:[]
});

function checked(value, max=2048) {
  if (typeof value !== 'string' || value.length > max) throw new Error('invalid-settings');
  return value.trim();
}

function apply(current, patch) {
  const next = {...current};
  for (const field of ['activeEC','isUseTag','isUseEnhanceArea']) {
    if (typeof patch[field] === 'boolean') next[field] = patch[field];
  }
  // Older QwQNT and upstream configurations called the receive preference useEncrypt.
  const preference=patch.defaultDecrypt ?? patch.useEncrypt;
  if (typeof preference==='boolean') next.defaultDecrypt=preference;
  if (Object.hasOwn(patch,'imageSummary')) {
    if (typeof patch.imageSummary!=='string' || patch.imageSummary.length>80 ||
        /[\x00-\x1f\x7f\u2028\u2029]/.test(patch.imageSummary)) throw new Error('invalid-summary');
    next.imageSummary=patch.imageSummary.trim() || defaults.imageSummary;
  }
  if (Object.hasOwn(patch,'cacheMode')) {
    if (!['off','session','week'].includes(patch.cacheMode)) throw new Error('invalid-settings');
    next.cacheMode=patch.cacheMode;
  }
  if (Object.hasOwn(patch,'attachmentMode')) {
    if (!['qlogo','native'].includes(patch.attachmentMode)) throw new Error('invalid-settings');
    next.attachmentMode=patch.attachmentMode;
  }
  if (Object.hasOwn(patch, 'mainColor')) {
    if (!/^#[0-9a-f]{6}$/i.test(patch.mainColor)) throw new Error('invalid-color');
    next.mainColor = patch.mainColor;
  }
  if (Object.hasOwn(patch, 'currentStyleName')) {
    if (!Object.hasOwn(styles,patch.currentStyleName)) throw new Error('invalid-style');
    next.currentStyleName = patch.currentStyleName;
  }
  if (patch.encryptionKey != null) {
    const key = checked(patch.encryptionKey);
    if (key) next.encryptionKey = key;
  }
  if (Object.hasOwn(patch,'independentKeyList')) {
    if (!Array.isArray(patch.independentKeyList) || patch.independentKeyList.length > 500) throw new Error('invalid-rows');
    const saved = new Map(current.independentKeyList.map(r=>[r.id,r.key]));
    const used = new Set();
    next.independentKeyList = [];
    for (const row of patch.independentKeyList) {
      const id = checked(String(row.id ?? ''), 128);
      const note = checked(row.note ?? '', 120);
      const key = checked(row.key ?? '') || saved.get(id);
      if (!id && !note && !key) continue;
      if (!id || !key || used.has(id)) throw new Error('invalid-peer');
      used.add(id);
      next.independentKeyList.push({id, note, key});
    }
  }
  if (next.activeEC && !next.encryptionKey && !next.independentKeyList.length) throw new Error('missing-key');
  return next;
}

function canDecrypt(config) {
  // A locked vault sets activeEC to block outgoing plaintext, but supplies no keys.
  return (config.activeEC || config.defaultDecrypt) && !!(config.encryptionKey || config.independentKeyList.length);
}

function publicView(config) {
  return {attachmentMode:config.attachmentMode,activeEC:config.activeEC,defaultDecrypt:config.defaultDecrypt,
    imageSummary:config.imageSummary,cacheMode:config.cacheMode,isUseTag:config.isUseTag,
    isUseEnhanceArea:config.isUseEnhanceArea, mainColor:config.mainColor, currentStyleName:config.currentStyleName,
    configured:!!config.encryptionKey || !!config.independentKeyList.length};
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true,mode:0o700});
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  } finally {
    try {fs.unlinkSync(tmp);} catch { /* successful rename */ }
  }
}

function createSettings(file, safeStorage, isReady=()=>true, hasQLogo=()=>false) {
  let current;
  let locked=false, rev=0, keyRev=0;
  // 只根据已加载的插件选路。旧版保存的是当时的模式，不是新的手动偏好。
  // 附件队列用对象身份检查配置是否改变，模式未变时必须返回原对象。
  function resolveMode(c) {
    const mode = hasQLogo() && c.attachmentPreference !== 'native' ? 'qlogo' : 'native';
    return c.attachmentMode === mode ? c : {...c, attachmentMode:mode};
  }
  const available=()=>{
    try {
      return isReady() && !!safeStorage?.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend?.() !== 'basic_text');
    } catch {return false;}
  };
  function read() {
    if (current) {
      current=resolveMode(current);
      return current;
    }
    // The key store is unavailable until Electron emits ready. Never cache that transient state.
    if (!isReady()) return {...defaults,encryptionKey:'',activeEC:fs.existsSync(file),defaultDecrypt:false};
    current = resolveMode({...defaults});
    if (!fs.existsSync(file)) return current;
    try {
      const obj = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/,''));
      if (obj.format !== 1 || !obj.options || typeof obj.options !== 'object') throw new Error('unknown-config');
      // Protected sending always persisted a vault. Do not silently substitute the
      // public built-in value if a previously protected configuration lost its keys.
      if (obj.options.activeEC && !obj.protectedKeys) throw new Error('store-locked');
      let secrets={};
      if (obj.protectedKeys) {
        if (!available()) throw new Error('store-locked');
        secrets=JSON.parse(safeStorage.decryptString(Buffer.from(obj.protectedKeys,'base64')));
        if (typeof secrets?.encryptionKey!=='string' || !Array.isArray(secrets.independentKeyList) ||
            (obj.options.activeEC && !secrets.encryptionKey.trim() && !secrets.independentKeyList.length)) {
          throw new Error('store-locked');
        }
      }
      current=apply(defaults,{...obj.options,...secrets});
      if (obj.options.attachmentPreference === 'native') current.attachmentPreference='native';
    } catch {
      // A corrupt/locked vault must never cause a previously protected message to be sent in the clear.
      locked = true;
      current={...defaults,encryptionKey:'',activeEC:true,defaultDecrypt:false};
    }
    current=resolveMode(current);
    return current;
  }
  function commit(next) {
    if (locked || !isReady()) throw new Error('store-locked');
    next=resolveMode(next);
    const secrets = {encryptionKey:next.encryptionKey,independentKeyList:next.independentKeyList};
    const options = publicView(next);
    options.attachmentPreference = next.attachmentPreference === 'native' ? 'native' : 'auto';
    delete options.configured;
    const useVault = available();
    const hasKeys=!!secrets.encryptionKey || !!secrets.independentKeyList.length;
    if (hasKeys && !useVault) throw new Error('unavailable');
    const protectedKeys = hasKeys ? safeStorage.encryptString(JSON.stringify(secrets)).toString('base64') : '';
    atomicWrite(file, {format:1, options, protectedKeys});
    // Cosmetic settings and send toggles do not invalidate a still-authorized preview.
    if (current.encryptionKey!==next.encryptionKey ||
        current.independentKeyList.length!==next.independentKeyList.length ||
        current.independentKeyList.some(({id,key},i)=>
          id!==next.independentKeyList[i].id || key!==next.independentKeyList[i].key)) keyRev++;
    current=next; rev++;
  }
  function view(settingsPage=false) {
    const c = read();
    const result={...publicView(c),locked,rev,keyRev,autoDecrypt:canDecrypt(c)};
    if (settingsPage) Object.assign(result, {hasQLogo:!!hasQLogo(),available:available(), hasGlobalKey:!!c.encryptionKey,
      usingBuiltinKey:c.encryptionKey===defaults.encryptionKey,
      independentKeyList:c.independentKeyList.map(({id,note})=>({id,note}))});
    return result;
  }
  // The normal state, settings view and save replies never carry secrets.
  function editable(expectedRevision) {
    const c=read();
    if (locked || !isReady()) throw new Error('store-locked');
    if (expectedRevision!==rev) throw new Error('conflict');
    return c;
  }
  return {
    read, view,
    defaultKey(expectedRevision) {
      return editable(expectedRevision).encryptionKey;
    },
    independentKeys(expectedRevision,ids) {
      const c=editable(expectedRevision);
      if (!Array.isArray(ids) || ids.length>500 || new Set(ids).size!==ids.length) throw new Error('invalid-rows');
      const saved=new Map(c.independentKeyList.map(r=>[r.id,r.key]));
      return ids.map(id=>{
        if (typeof id!=='string' || !saved.has(id)) throw new Error('invalid-peer');
        return saved.get(id);
      });
    },
    changeSession() {
      if (current) current={...current};
      keyRev++;rev++;
    },
    toggle() {
      const c = read();
      if (locked) throw new Error('store-locked');
      commit(apply(c,{activeEC:!c.activeEC}));
    },
    save(patch, expectedRevision) {
      const c = read();
      if (locked) throw new Error('store-locked');
      if (expectedRevision!==rev) throw new Error('conflict');
      if (Object.hasOwn(patch,'encryptionKey') && !checked(patch.encryptionKey)) throw new Error('empty-key');
      const next=apply(c,patch);
      // 无图床时保存其他设置，不应把自动回退的原生附件锁定为手动偏好。
      if (hasQLogo() && Object.hasOwn(patch,'attachmentMode')) {
        next.attachmentPreference=patch.attachmentMode==='native' ? 'native' : 'auto';
      }
      commit(next);
    },
    importFrom(fileName) {
      const c = read();
      if (fs.statSync(fileName).size > 1024*1024) throw new Error('bad-import');
      const incoming=JSON.parse(fs.readFileSync(fileName,'utf8').replace(/^\uFEFF/,''));
      if (typeof incoming.encryptionKey!=='string' && !Array.isArray(incoming.independentKeyList)) throw new Error('bad-import');
      const next=apply(defaults,{...incoming,activeEC:false});
      if (c.activeEC) throw new Error('disable-first');
      commit(next);
    }
  };
}
module.exports={createSettings,defaults,apply,canDecrypt};
