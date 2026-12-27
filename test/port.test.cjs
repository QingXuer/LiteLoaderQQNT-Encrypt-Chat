'use strict';
// Offline only. All keys, messages and attachments here are generated test fixtures.
const { test }=require('node:test');
const assert=require('node:assert/strict');
const { EventEmitter }=require('node:events');
const { randomBytes, createCipheriv, createDecipheriv, createHash }=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const wire=require('../src/codec.cjs'), carrier=require('../src/carrier.cjs');
const { defaults, apply, createSettings, canDecrypt }=require('../src/settings.cjs');
const { createAttachments, localPath }=require('../src/attachments.cjs');
const { createImageCache }=require('../src/image-cache.cjs');
const { viewerRequest }=require('../src/viewer.cjs');
const { transformed, intercept, SEND }=require('../src/outgoing.cjs');
const { createCloud }=require('../src/cloud.cjs');
const styles=require('../src/styles.cjs');
const cfg=apply(defaults,{activeEC:true,encryptionKey:'offline-fixture-'+randomBytes(16).toString('hex'),
  independentKeyList:[{note:'test',id:'42',key:randomBytes(20).toString('hex')}]});
const key=wire.keyFor(cfg,'42');
const temp=t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qec-test-'));
  t.after(()=>{
    if (path.dirname(dir)===path.resolve(os.tmpdir()) && path.basename(dir).startsWith('qec-test-')) {
      fs.rmSync(dir,{recursive:true,force:true});
    }
  });
  return dir;
};
const txt=content=>({elementType:1,textElement:{content,atType:0,atUid:''}});
const request=msgElements=>({peer:{peerUid:'42',chatType:2},msgElements});
const command=msg=>[{callbackId:'fixture',eventName:'ntApi'}, {cmdName:SEND,cmdType:'invoke',payload:[msg,null]}];
const host='https://p.qlogo.cn/homework/0/test-fixture/';
const fakeStorage={
  isEncryptionAvailable:()=>true,
  encryptString: s=>wire.seal(Buffer.from(s),key),
  decryptString: b=>wire.open(b,key).toString()
};

test('v3 Base16 variation selector layout including leading zero bytes',()=>{
  for (const [hex, digits] of [['',''],['00','0'],['0000','00'],['0001','01'],['000f10','0f10'],['00ab12','0ab12'],['af','af']]) {
    const b=Buffer.from(hex,'hex'),encoded=[...digits].map(x=>String.fromCharCode(0xfe00+parseInt(x,16))).join('');
    assert.equal(wire.encode(b),encoded);
    assert.deepEqual(wire.decode(encoded+'喵'),b);
  }
});

test('six labels, emoji, newlines and spaces interoperate with upstream GCM byte layout',()=>{
  assert.equal(Object.keys(styles).length,6);
  const referenceKey=createHash('sha256').update(cfg.independentKeyList[0].key.trim()).digest();
  const text='  离线测试 🌙\n<em>hello</em> @test   ';
  for(const style of Object.keys(styles)) {
    const encoded=wire.encryptText(text,key,style),body=wire.decode(encoded);
    const d=createDecipheriv('aes-256-gcm',referenceKey,body.subarray(0,16));
    d.setAuthTag(body.subarray(-16));
    assert.equal(Buffer.concat([d.update(body.subarray(16,-16)),d.final()]).toString(),text);
    const iv=randomBytes(16), c=createCipheriv('aes-256-gcm',referenceKey,iv);
    const old=Buffer.concat([iv,c.update(text),c.final(),c.getAuthTag()]);
    assert.equal(wire.decryptText(wire.encode(old)+'喵',key),text);
    assert.equal(wire.decryptText(encoded,wire.keyFor(cfg,'other')), null);
    body[body.length-1]^=1;
    assert.equal(wire.decryptText(wire.encode(body),key),null);
  }
});
test('new installations use the exact built-in default and keep encryption opt-in',t=>{
  const file=path.join(temp(t),'config.json');
  const store=createSettings(file,fakeStorage);
  const expected='Sylphiette·Greyrat';
  assert.equal(defaults.encryptionKey,expected);
  assert.equal(store.defaultKey(0),expected);
  assert.equal(store.view().activeEC,false);
  assert.equal(store.view(true).usingBuiltinKey,true);
  assert.ok(!JSON.stringify(store.view()).includes(expected));
  store.toggle();
  const outgoing=transformed(request([txt('local fixture')]),store.read(),{});
  assert.equal(wire.decryptText(outgoing[0].textElement.content,createHash('sha256').update(expected).digest()),'local fixture');
  assert.equal(createSettings(file,fakeStorage).defaultKey(0),expected);
  assert.ok(!fs.readFileSync(file,'utf8').includes(expected));
  assert.throws(()=>store.defaultKey(0),/conflict/);
  assert.throws(()=>store.save({encryptionKey:'   '},1),/empty-key/);
  store.save({encryptionKey:'private fixture'},1);
  assert.equal(store.defaultKey(2),'private fixture');
  assert.equal(store.view(true).usingBuiltinKey,false);
  store.save({mainColor:'#224466'},2);
  assert.equal(createSettings(file,fakeStorage).defaultKey(0),'private fixture');
});
test('legacy empty defaults get the built-in key without replacing independent keys',t=>{
  const file=path.join(temp(t),'config.json');
  const legacy={encryptionKey:'',independentKeyList:cfg.independentKeyList};
  fs.writeFileSync(file,JSON.stringify({format:1,options:{activeEC:false},
    protectedKeys:fakeStorage.encryptString(JSON.stringify(legacy)).toString('base64')}));
  const store=createSettings(file,fakeStorage);
  assert.equal(store.defaultKey(0),'Sylphiette·Greyrat');
  assert.deepEqual(wire.keyFor(store.read(),'42'),key);
  assert.deepEqual(wire.keyFor(store.read(),'other'),wire.keyFor(defaults,'other'));
  assert.ok(!JSON.stringify(store.view(true)).includes(cfg.independentKeyList[0].key));
});
test('saved peer passwords are fetched by id and revision and survive isolated edits',t=>{
  const file=path.join(temp(t),'config.json');
  const store=createSettings(file,fakeStorage);
  const a=cfg.independentKeyList[0], b={id:'u_fixture',note:'example',key:'another-fixture-key'};
  store.save({...cfg,independentKeyList:[a,b]},0);
  const view=store.view(true);
  assert.deepEqual(view.independentKeyList,[{id:a.id,note:a.note},{id:b.id,note:b.note}]);
  assert.deepEqual(store.independentKeys(1,[b.id,a.id]),[b.key,a.key]);
  assert.throws(()=>store.independentKeys(1,['unknown']),/invalid-peer/);
  assert.throws(()=>store.independentKeys(1,['42','42']),/invalid-rows/);
  assert.throws(()=>store.independentKeys(1,[42]),/invalid-peer/);
  store.save({independentKeyList:[{id:a.id,note:'change note only'},{id:b.id,key:'replacement'}]},1);
  assert.throws(()=>store.independentKeys(1,[b.id]),/conflict/);
  assert.equal(store.view().keyRev,view.keyRev+1);
  const reloaded=createSettings(file,fakeStorage);
  assert.deepEqual(reloaded.independentKeys(0,[a.id,b.id]),[a.key,'replacement']);
  assert.equal(reloaded.defaultKey(0),cfg.encryptionKey);
  assert.ok(!fs.readFileSync(file,'utf8').includes('replacement'));
  assert.throws(()=>reloaded.save({independentKeyList:[{id:'new-id'}]},0),/invalid-peer/);
  reloaded.save({independentKeyList:[{id:b.id}]},0);
  assert.throws(()=>reloaded.independentKeys(1,[a.id]),/invalid-peer/);
});
test('attachment transport follows the loaded optional plugin without opening settings', t=>{
  const file=path.join(temp(t),'config.json');
  let loaded=false;
  const store=createSettings(file,fakeStorage,()=>true,()=>loaded);
  const initial=store.read();
  assert.equal(initial.attachmentMode,'native');
  assert.equal(store.view(true).hasQLogo,false);
  assert.equal(store.read(),initial);
  loaded=true;
  const cloud=store.read();
  assert.equal(cloud.attachmentMode,'qlogo');
  assert.equal(store.read(),cloud);
  assert.equal(store.view(true).hasQLogo,true);
  loaded=false;
  assert.equal(store.read().attachmentMode,'native');
  assert.equal(fs.existsSync(file),false);
});

test('old settings follow the installed plugin and retain manual native selections made after upgrade',t=>{
  const file=path.join(temp(t),'config.json');
  const start=loaded=>createSettings(file,fakeStorage,()=>true,()=>loaded);
  for(const oldMode of ['native','qlogo']) {
    const legacy=JSON.stringify({format:1,options:{attachmentMode:oldMode}});
    fs.writeFileSync(file,legacy);
    assert.equal(start(true).read().attachmentMode,'qlogo');
    assert.equal(start(false).read().attachmentMode,'native');
    assert.equal(fs.readFileSync(file,'utf8'),legacy);
  }
  const absent=start(false);
  absent.save({attachmentMode:'native',imageSummary:'example'},0);
  const present=start(true);
  assert.equal(present.read().attachmentMode,'qlogo');
  present.save({attachmentMode:'native'},0);
  assert.equal(start(true).read().attachmentMode,'native');
  const interim=start(false);
  interim.toggle();
  interim.toggle();
  assert.equal(start(true).read().attachmentMode,'native');
  start(true).save({attachmentMode:'qlogo'},0);
  assert.equal(start(true).read().attachmentMode,'qlogo');
  assert.equal(start(false).read().attachmentMode,'native');
  assert.equal(start(true).read().imageSummary,'example');
});

test('without QLogo an encrypted file follows the native attachment path and never starts an upload',t=>{
  const dir=temp(t), file=path.join(dir,'example.txt');
  fs.writeFileSync(file,'sample-data');
  const store=createSettings(path.join(dir,'config.json'),fakeStorage,()=>true,()=>false);
  store.save({...cfg,attachmentMode:'qlogo'},0);
  assert.equal(store.read().attachmentMode,'native');
  const media=createAttachments(dir);
  const main=new EventEmitter();
  const queue=createCloud({ipcMain:main,store,media,resolveSender:()=>assert.fail('unexpected upload'),blocked:()=>assert.fail()});
  const hook=intercept(store,media,()=>assert.fail('blocked native file'),queue);
  const payload=request([{elementType:3,fileElement:{fileName:'example.txt',filePath:file}}]);
  assert.equal(hook({},false,'RM_IPCFROM_RENDERER1',command(payload)),undefined);
  const result=payload.msgElements[0].fileElement;
  assert.ok(result.fileName.endsWith('.ec'));
  assert.notEqual(result.filePath,file);
  assert.ok(fs.existsSync(result.filePath));
});

test('ordinary views omit secrets and a locked vault never falls back to the built-in key',t=>{
  const dir=temp(t), file=path.join(dir,'config.json');
  const store=createSettings(file,fakeStorage);
  assert.equal(store.view().attachmentMode,'native');
  assert.equal(store.view().cacheMode,'session');
  assert.throws(()=>store.save({cacheMode:'invalid'},0),/invalid-settings/);
  store.save(cfg,0);
  assert.ok(!fs.readFileSync(file,'utf8').includes(cfg.encryptionKey));
  assert.ok(!JSON.stringify(store.view(true)).includes(cfg.independentKeyList[0].key));
  assert.ok(!JSON.stringify(store.view(true)).includes(cfg.encryptionKey));
  assert.equal(store.defaultKey(1),cfg.encryptionKey);
  assert.equal(store.view().activeEC,true);
  const reloaded=createSettings(file,fakeStorage);
  assert.equal(reloaded.read().encryptionKey,cfg.encryptionKey);
  reloaded.save({...reloaded.view(true), independentKeyList:[{id:'42',note:'renamed',key:''}]},0);
  assert.equal(reloaded.read().independentKeyList[0].key,cfg.independentKeyList[0].key);
  assert.throws(()=>reloaded.save({},0),/conflict/);
  const locked=createSettings(file,{isEncryptionAvailable:()=>false});
  assert.equal(locked.view().activeEC,true);
  assert.equal(locked.view().locked,true);
  assert.equal(locked.view().autoDecrypt,false);
  assert.equal(locked.read().encryptionKey,'');
  assert.throws(()=>locked.defaultKey(0),/store-locked/);
  assert.throws(()=>locked.independentKeys(0,['42']),/store-locked/);
  assert.throws(()=>wire.keyFor(locked.read(),'other'),/missing-key/);
  assert.throws(()=>locked.toggle(),/store-locked/);
  assert.equal(createSettings(file,fakeStorage).read().encryptionKey,cfg.encryptionKey);
});
test('missing or malformed saved keys cannot silently change protected sends to the public default',t=>{
  const file=path.join(temp(t),'config.json');
  for (const protectedKeys of ['',fakeStorage.encryptString('{}').toString('base64'),'not-a-vault']) {
    fs.writeFileSync(file,JSON.stringify({format:1,options:{activeEC:true},protectedKeys}));
    const store=createSettings(file,fakeStorage);
    assert.equal(store.view().locked,true);
    assert.equal(store.view().autoDecrypt,false);
    assert.throws(()=>store.defaultKey(0),/store-locked/);
    const packet=command(request([txt('local only')]));
    assert.deepEqual(intercept(store,{},()=>{})({},false,'',packet),{action:'block'});
    assert.equal(packet[1].payload[0].msgElements[0].textElement.content,'local only');
  }
});
test('default decryption migrates the old preference and image summaries survive a reload',t=>{
  const file=path.join(temp(t),'config.json');
  assert.equal(defaults.imageSummary,'[图片]');
  assert.equal(defaults.defaultDecrypt,true);
  assert.equal(canDecrypt(defaults),true);
  for (const useEncrypt of [false,true]) {
    fs.writeFileSync(file,JSON.stringify({format:1,options:{useEncrypt},protectedKeys:''}));
    const store=createSettings(file,fakeStorage);
    assert.equal(store.view(true).defaultDecrypt,useEncrypt);
    assert.equal(store.view().imageSummary,'[图片]');
    store.save({imageSummary:'  [旅行照片]  ',encryptionKey:cfg.encryptionKey,cacheMode:'week'},0);
    const next=createSettings(file,fakeStorage);
    assert.equal(next.view().defaultDecrypt,useEncrypt);
    assert.equal(next.view(true).imageSummary,'[旅行照片]');
    assert.equal(next.view(true).cacheMode,'week');
    assert.equal(next.view().autoDecrypt,useEncrypt);
    assert.equal(next.read().encryptionKey,cfg.encryptionKey);
    next.save({imageSummary:'   '},0);
    assert.equal(next.view().imageSummary,'[图片]');
  }
  for(const imageSummary of [null,42,'a\nb','\0','x'.repeat(81)]) {
    assert.throws(()=>apply(cfg,{imageSummary}),/invalid-summary/);
  }
  assert.equal(apply(defaults,{useEncrypt:true,defaultDecrypt:false}).defaultDecrypt,false);
});
test('all four switch combinations use the same decryption rule and preserve key revisions',t=>{
  const store=createSettings(path.join(temp(t),'config.json'),fakeStorage);
  store.save(cfg,0);
  const revision=store.view().keyRev;
  for(const defaultDecrypt of [true,false]) {
    for(const activeEC of [false,true]) {
      store.save({activeEC,defaultDecrypt},store.view().rev);
      assert.equal(store.view().autoDecrypt,activeEC || defaultDecrypt);
      assert.equal(canDecrypt(store.read()),activeEC || defaultDecrypt);
      assert.equal(store.view().defaultDecrypt,defaultDecrypt);
      assert.equal(store.view().keyRev,revision);
    }
  }
  store.save({mainColor:'#112233',independentKeyList:[{id:'42',key:'',note:'new'}]},store.view().rev);
  assert.equal(store.view().keyRev,revision);
  store.save({independentKeyList:[{id:'42',key:'new-key'}]},store.view().rev);
  assert.equal(store.view().keyRev,revision+1);
  store.save({encryptionKey:'fresh-key'},store.view().rev);
  assert.equal(store.view().keyRev,revision+2);
  store.changeSession();
  assert.equal(store.view().keyRev,revision+3);
});
test('explicit old configuration import excludes paths and starts with encryption off',t=>{
  const dir=temp(t),old=path.join(dir,'old.json'), dest=path.join(dir,'new.json');
  const data=JSON.stringify({...cfg,configPath:'wrong',independentKeyList:[...cfg.independentKeyList,{note:'',id:'',key:''}]});
  fs.writeFileSync(old,data);
  const state=createSettings(dest,fakeStorage);
  state.importFrom(old);
  assert.equal(state.view().activeEC,false);
  assert.equal(state.read().independentKeyList.length,1);
  assert.equal(state.read().encryptionKey,cfg.encryptionKey);
  assert.equal(state.read().configPath,undefined);
  assert.equal(fs.readFileSync(old,'utf8'),data);
});
test('normal messages remain unchanged when off, mixed text is protected once and mentions are preserved',()=>{
  const mention=txt('@Friend');mention.textElement.atUid='u_fixture';mention.textElement.atType=1;
  const original=txt('unit test');
  const req=request([original,mention,{elementType:6},{elementType:7}]);
  const hook=intercept({read:()=>defaults},{},()=>assert.fail('unexpected'));
  assert.equal(hook({},false,'',command(req)),undefined);
  assert.equal(req.msgElements[0].textElement.content,'unit test');
  const out=transformed(req,cfg,{});
  assert.equal(wire.decryptText(out[0].textElement.content,key),'unit test');
  assert.deepEqual(out.slice(1),req.msgElements.slice(1));
  assert.deepEqual(transformed(request(out),cfg,{}),out);
  assert.equal(original.textElement.content,'unit test');
});
test('returns a synchronous block on error, even if notification delivery fails',()=>{
  const s=intercept({read:()=>cfg},{},()=>{throw new Error('closed')});
  for (const req of [null,request([txt('test'),{elementType:9}]),request([{elementType:2,picElement:{}}])]) {
    assert.deepEqual(s({},false,'RM_IPCFROM_RENDERER2',command(req)),{action:'block'});
  }
  assert.equal(s({},false,'channel',[{}, {cmdName:'unrelated'}]),undefined);
});
test('photos use independent, unmodified source files and authenticated v3 GIF envelopes',async t=>{
  const dir=temp(t), pic=path.join(dir,'input.png');
  fs.writeFileSync(pic,wire.PNG);
  const m=createAttachments(dir);
  const input={sourcePath:pic,fileName:'input.png',thumbPath:new Map([['original',pic]])};
  const a=m.forImage(input,key,'42'),b=m.forImage(input,key,'42');
  assert.notEqual(a.sourcePath,b.sourcePath);
  assert.equal(a.picWidth,1);
  assert.equal(a.summary,'[图片]');
  assert.equal(m.forImage(a,key,'42','[已发送]').summary,'[已发送]');
  assert.equal(a.thumbPath,null);
  assert.equal(a.thumbFileSize,0);
  assert.equal(fs.readFileSync(pic).equals(wire.PNG),true);
  const bytes=fs.readFileSync(a.sourcePath);
  assert.equal(bytes.subarray(0,35).equals(wire.GIF),true);
  assert.equal(wire.decryptImage(bytes,key).equals(wire.PNG),true);
  assert.equal(createHash('md5').update(bytes).digest('hex'),a.md5HexStr);
  const preview=await m.image(a.sourcePath,'42',cfg);
  assert.equal(preview.mime,'image/png');
  assert.equal(preview.cacheable,true);
  assert.equal(await m.image(a.sourcePath,'other',cfg),null);
  const arbitrary=path.join(dir,'outside.gif');fs.writeFileSync(arbitrary,bytes);
  assert.equal(await m.image(arbitrary,'42',cfg),null);
  assert.equal(localPath('https://outside.invalid/file.gif'),'');
});

test('decryptedImgs reuses plaintext images across windows and rejects stale, missing or altered data',async t=>{
  const dir=temp(t), cache=createImageCache(dir), media=createAttachments(dir);
  const folder=path.join(dir,'decryptedImgs'), source=path.join(dir,'nt_qq','Pic','Ori','in.gif');
  fs.mkdirSync(path.dirname(source),{recursive:true});
  fs.writeFileSync(source,wire.encryptImage(wire.PNG,key));
  await cache.configure('session');
  let loads=0;
  const preview=async()=>{
    const lookup=cache.forAccount('account');
    const value=await media.image(source,'42',cfg,(file,stat,peer,key,run)=>
      lookup(file,stat,peer,key,()=>{loads++;return run();}));
    if (value) assert.equal(value.cacheable,false);
    return value && Buffer.from(value.bytes);
  };
  const values=await Promise.all([preview(),preview(),preview()]);
  for (const value of values) assert.deepEqual(value,wire.PNG);
  assert.equal(loads,1);
  const files=fs.readdirSync(folder);
  assert.equal(files.length,1);
  assert.match(files[0],/^qec-s-[a-f0-9]+-[a-f0-9]+\.png$/);
  const file=path.join(folder,files[0]);
  assert.deepEqual(fs.readFileSync(file),wire.PNG);
  assert.deepEqual(await preview(),wire.PNG);
  assert.equal(loads,1);
  fs.writeFileSync(file,Buffer.alloc(wire.PNG.length,42));
  assert.deepEqual(await preview(),wire.PNG);
  assert.equal(loads,2);
  fs.unlinkSync(file);
  assert.deepEqual(await preview(),wire.PNG);
  assert.equal(loads,3);
  fs.writeFileSync(source,wire.encryptImage(wire.GIF,key));
  assert.deepEqual(await preview(),wire.GIF);
  assert.equal(loads,4);
  fs.writeFileSync(source,wire.GIF);
  assert.equal(await preview(),null);
  const unrelated=path.join(folder,'keep.png');
  fs.writeFileSync(unrelated,wire.PNG);
  cache.shutdown();
  assert.deepEqual(fs.readdirSync(folder),['keep.png']);
});
test('chunked previews never publish partial, corrupt or wrong-key image data',async t=>{
  const dir=temp(t),media=createAttachments(dir),cache=createImageCache(dir);
  const source=path.join(dir,'nt_qq','Pic','Ori','image.gif');
  fs.mkdirSync(path.dirname(source),{recursive:true});
  await cache.configure('session');
  const bytes=Buffer.concat([wire.PNG,Buffer.alloc(2*1024*1024+5,7)]);
  const encrypted=wire.encryptImage(bytes,key);
  const read=()=>media.image(source,'42',cfg,cache.forAccount('user'));
  for (const invalid of [wire.encryptImage(bytes,randomBytes(32)),encrypted.subarray(0,-1),encrypted.subarray(0,20)]) {
    fs.writeFileSync(source,invalid);
    assert.equal(await read(),null);
  }
  for(const index of [0,50,1024*1024,encrypted.length-1]) {
    const changed=Buffer.from(encrypted);
    changed[index]^=1;
    fs.writeFileSync(source,changed);
    assert.equal(await read(),null);
  }
  assert.ok(!fs.existsSync(path.join(dir,'decryptedImgs')));
  fs.writeFileSync(source,encrypted);
  assert.ok(Buffer.from((await read()).bytes).equals(bytes));
  cache.shutdown();
});

test('weekly cache isolates accounts, peers and keys and expires on restart',async t=>{
  const dir=temp(t), folder=path.join(dir,'decryptedImgs');
  const stamp={ino:1,size:128,mtimeMs:500,ctimeMs:500};
  let loads=0;
  const get=(cache,user='user',peer='42',secret=key)=>cache.forAccount(user)(
    'same-path',stamp,peer,secret,async()=>{loads++;return wire.PNG;});
  const first=createImageCache(dir);
  await first.configure('week');
  await get(first);
  first.shutdown();
  const next=createImageCache(dir);
  await next.configure('week');
  assert.deepEqual(await get(next),wire.PNG);
  assert.equal(loads,1);
  await get(next,'other');
  await get(next,'user','43');
  await get(next,'user','42',randomBytes(32));
  assert.equal(loads,4);
  assert.equal(fs.readdirSync(folder).length,4);
  const past=new Date(Date.now()-8*86400000);
  for (const file of fs.readdirSync(folder)) fs.utimesSync(path.join(folder,file),past,past);
  await next.configure('week');
  assert.deepEqual(fs.readdirSync(folder),[]);
  await get(next);
  assert.equal(loads,5);
  await next.clear();
  assert.deepEqual(fs.readdirSync(folder),[]);
});

test('large images use QwQNT storage references, with checked bytes available for unsupported viewers',async t=>{
  const dir=temp(t), cache=createImageCache(dir), media=createAttachments(dir);
  const src=path.join(dir,'nt_qq','Pic','Ori','large.gif');
  const image=Buffer.concat([wire.PNG,Buffer.alloc(1536*1024,23)]);
  fs.mkdirSync(path.dirname(src),{recursive:true});
  fs.writeFileSync(src,wire.encryptImage(image,key));
  await cache.configure('week');
  let loads=0,file;
  const read=(urlFor=f=>{file=f;return 'storage://data/'+path.basename(f);})=>{
    const lookup=cache.forAccount('me',urlFor);
    return media.image(src,'42',cfg,(source,stat,peer,key,decrypt)=>
      lookup(source,stat,peer,key,()=>{loads++;return decrypt();}));
  };
  const ready=await read();
  assert.match(ready.cacheUrl,/^storage:\/\/data\/qec-w-/);
  assert.equal(ready.bytes,undefined);
  assert.equal(ready.mime,'image/png');
  assert.ok(fs.readFileSync(file).equals(image));
  assert.deepEqual(await read(),ready);
  assert.ok(Buffer.from((await read(null)).bytes).equals(image));
  assert.ok(Buffer.from((await read(()=>{throw Error('unsupported');})).bytes).equals(image));
  assert.equal(loads,1);
  fs.writeFileSync(file,Buffer.alloc(image.length));
  const newer=new Date(Date.now()-10000);
  fs.utimesSync(file,newer,newer);
  assert.deepEqual(await read(),ready);
  assert.equal(loads,2);
  assert.ok(fs.readFileSync(file).equals(image));
  await cache.configure('week');
  assert.deepEqual(await read(),ready);
  assert.equal(loads,2);
  await cache.clear();
});

test('image cache enforces LRU and byte limits, never persists failed or disabled decryptions',async t=>{
  const dir=temp(t), folder=path.join(dir,'decryptedImgs');
  const cache=createImageCache(dir,{maxBytes:2*wire.PNG.length,maxFiles:2});
  let loads=0;
  const get=(id,result=wire.PNG)=>cache.forAccount('user')(id,{},'42',key,async()=>{loads++;return result;});
  await cache.configure('session');
  await get('a');await get('b');await get('a');await get('c');await get('a');
  assert.equal(loads,3);
  assert.equal(fs.readdirSync(folder).length,2);
  await get('b');
  assert.equal(loads,4);
  const tooBig=Buffer.concat([wire.PNG,Buffer.alloc(1024)]);
  assert.deepEqual(await get('large',tooBig),tooBig);
  assert.deepEqual(await get('large',tooBig),tooBig);
  assert.equal(loads,6);
  assert.equal(await get('miss',null),null);
  assert.deepEqual(await get('miss'),wire.PNG);
  assert.equal(loads,8);
  await cache.configure('session');
  assert.deepEqual(fs.readdirSync(folder),[]);
  await cache.configure('off');
  assert.deepEqual(await get('miss'),wire.PNG);
  assert.deepEqual(fs.readdirSync(folder),[]);
});

test('clear cancels in-flight writes and an unusable cache directory still allows decryption',async t=>{
  const dir=temp(t), folder=path.join(dir,'decryptedImgs'), cache=createImageCache(dir);
  await cache.configure('session');
  let finish,begin;
  const started=new Promise(resolve=>{begin=resolve;});
  const pending=cache.forAccount('u')('img',{},'42',key,()=>new Promise(resolve=>{finish=resolve;begin();}));
  await started;
  await cache.clear();
  finish(wire.PNG);
  assert.equal(await pending,null);
  assert.ok(!fs.existsSync(folder) || !fs.readdirSync(folder).length);
  fs.writeFileSync(folder,'unrelated');
  assert.deepEqual(await cache.forAccount('u')('img',{},'42',key,async()=>wire.PNG),wire.PNG);
  await assert.rejects(cache.clear(),/unsafe-cache/);
  assert.equal(fs.readFileSync(folder,'utf8'),'unrelated');
});
test('native attachments and legacy encrypted PNGs can be saved without changing the source',t=>{
  const dir=temp(t), src=path.join(dir,'sensitive.txt'),m=createAttachments(dir);
  const bytes=Buffer.from('fixture-file-content');
  fs.writeFileSync(src,bytes);
  const file=m.forFile({filePath:src,fileName:'../../sensitive.txt'},key);
  assert.equal(path.extname(file.fileName),'.ec');
  assert.ok(!file.fileName.includes('sensitive'));
  assert.equal(fs.readFileSync(file.filePath).includes(bytes),false);
  assert.deepEqual(m.openFile(file.filePath,'42',cfg),{name:'sensitive.txt',data:bytes});
  assert.equal(m.openFile(file.filePath,'91',cfg),null);
  const legacy=path.join(dir,'legacy.png');
  fs.writeFileSync(legacy,Buffer.concat([wire.PNG,wire.seal(bytes,wire.keyFor(cfg,''))]));
  assert.deepEqual(m.openFile(legacy,'42',cfg,'../f.txt'),{name:'f.txt',data:bytes});
  assert.deepEqual(fs.readFileSync(src),bytes);
  const card=wire.oldFileInfo(JSON.stringify({type:'ec-encrypted-file',encryptionKey:cfg.encryptionKey,fileName:'../../f.txt',fileUrl:'javascript:x'}));
  assert.deepEqual(card,{name:'f.txt',url:''});
});

test('the full 20 MiB file limit and empty, short and odd-sized files round-trip through opaque PNG pixels',()=>{
  for (const length of [0,1,2,3,56,101,8193,wire.LIMIT]) {
    const bytes=Buffer.alloc(length,47), envelope=wire.encryptFile(bytes,'example.bin',key);
    const png=carrier.toPNG(envelope);
    assert.ok(png.length<carrier.MAX_PNG);
    assert.ok(png.subarray(0,8).equals(wire.PNG.subarray(0,8)));
    const recovered=wire.decryptFile(carrier.fromPNG(png),key);
    assert.equal(recovered.name,'example.bin');
    assert.ok(recovered.data.equals(bytes));
  }
  assert.throws(()=>wire.encryptFile(Buffer.alloc(wire.LIMIT+1),'over.bin',key),/file-size/);
});
test('verified upload and double download use bounded GETs without ambient credentials',async()=>{
  const plain=Buffer.from('secret-test-fixture');
  const file=wire.encryptFile(plain,'report.txt',key);
  let body;
  const fakeFetch=async (url,opts)=>{
    assert.equal(url,host);assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
    return new Response(body);
  };
  const proof=await carrier.uploadVerified(file,async png=>{
    assert.ok(!png.includes(plain));body=png;return host;
  },fakeFetch);
  assert.equal(proof.url,host);
  const restored=await carrier.downloadVerified(proof,fakeFetch);
  assert.deepEqual(wire.decryptFile(restored,key),{name:'report.txt',data:plain});
  body=carrier.toPNG(wire.encryptFile(Buffer.from('different'),'a',key));
  await assert.rejects(carrier.downloadVerified(proof,fakeFetch),/cloud-modified/);
  await assert.rejects(carrier.uploadVerified(file,async()=>host,fakeFetch),/cloud-modified/);
});
test('altered images, unsafe addresses, redirects, errors and oversized downloads stop the transaction',async()=>{
  const body=carrier.toPNG(wire.encryptFile(Buffer.from('demo'),'note.txt',key));
  body[48]^=1;
  assert.throws(()=>carrier.fromPNG(body),/cloud-modified/);
  assert.throws(()=>carrier.fromPNG(Buffer.from([255,216,255,24])),/cloud-modified/);
  for(const invalid of ['http://p.qlogo.cn/path','https://p.qlogo.cn.evil.invalid/pic','https://user@p.qlogo.cn/pic',
    'https://p.qlogo.cn:1337/img','file:///a','https://localhost/x','https://p.qlogo.cn/']) {
    assert.throws(()=>carrier.cdn(invalid),/cloud-url/);
  }
  for(const status of [302,403,404]) {
    await assert.rejects(carrier.fetchPNG(host,async()=>new Response('x',{status})),/cloud-download/);
  }
  await assert.rejects(carrier.fetchPNG(host,async()=>new Response('x',{headers:{'content-length':String(carrier.MAX_PNG+1)}})),/cloud-size/);
  await assert.rejects(carrier.fetchPNG(host,async()=>new Response(Buffer.alloc(carrier.MAX_PNG+1))),/cloud-size/);
});
function fakePreload(ipcRenderer){
  let adapter;
  const code=fs.readFileSync(path.join(__dirname,'../src/preload.cjs'),'utf8');
  vm.runInNewContext(code,{setTimeout,clearTimeout,require:n=>{
    assert.equal(n,'electron');
    return {ipcRenderer,contextBridge:{exposeInMainWorld:(_,object)=>{adapter=object;}}};
  }});
  return adapter;
}

test('QQ viewer uses verified local files, the clicked index and its actual dimensions without exposing keys',async t=>{
  const root=temp(t),dir=path.join(root,'nt_qq','Pic','Ori'),cache=createImageCache(root),media=createAttachments(root);
  await cache.configure('session');
  fs.mkdirSync(dir,{recursive:true});
  const items=[];
  for(const n of [0,1,2,3]) {
    const src=path.join(dir,'picture-'+n+'.gif');
    fs.writeFileSync(src,wire.encryptImage(n===3?wire.GIF:wire.PNG,key));
    items.push({src,width:400+n,height:300+n,cacheFile:'ignored',originPath:'https://not-used.invalid/image'});
    if (n!==0) assert.ok(await media.image(src,'42',cfg,cache.forAccount('me')));
  }
  const lookup=(src,peer,existingOnly)=>media.image(src,peer,cfg,cache.forAccount('me',null,{viewer:true,existingOnly}),true);
  const options={items,peer:'42',index:2,lookup,current:()=>true};
  const job=await viewerRequest(options);
  assert.equal(job.mediaList.length,3);
  assert.equal(job.index,1);
  assert.equal(job.businessScene,2);
  assert.ok(job.supportedOperation.includes('save') && job.supportedOperation.includes('copy'));
  const target=job.mediaList[job.index];
  assert.equal(target.type,'image');
  assert.deepEqual(job.poster,{src:target.originPath,width:402,height:302});
  assert.ok(target.originPath.startsWith('appimg://'));
  assert.equal(localPath(target.originPath),target.context.sourcePath);
  assert.equal(path.dirname(target.context.sourcePath),path.join(root,'decryptedImgs'));
  assert.deepEqual(fs.readFileSync(target.context.sourcePath),wire.PNG);
  for (const s of ['https://','ignored',cfg.encryptionKey,cfg.independentKeyList[0].key,'picture-2.gif']) assert.ok(!JSON.stringify(job).includes(s));
  const ipc=new EventEmitter(),api=fakePreload(ipc),sent=[];
  ipc.invoke=async (channel,input,index,peer,rev)=>{
    assert.equal(channel,'qwqnt-encrypt-chat:viewer');
    assert.deepEqual(input,items);assert.equal(index,2);assert.equal(peer,'42');assert.equal(rev,1);
    return {value:{id:8,payload:job}};
  };
  ipc.send=(...args)=>sent.push(args);
  assert.equal(await api.openImages(items,2,'42',1),true);
  assert.equal(sent.length,1);
  const [channel,head,packet]=sent[0];
  assert.equal(channel,'RM_IPCFROM_RENDERER8');
  assert.equal(head.eventName,'BusinessApi');
  assert.equal(packet.cmdName,'openMediaViewer');
  assert.equal(packet.payload[0],job);
  ipc.invoke=async()=>({value:null});
  assert.equal(await api.openImages(items,2,'42',1),false);
  assert.equal(sent.length,1);
  assert.equal(await viewerRequest({...options,peer:'other'}),null);
  assert.equal(await viewerRequest({...options,index:9}),null);
  assert.equal(await viewerRequest({...options,items:Array(33).fill(items[0])}),null);
  assert.equal(await viewerRequest({...options,current:()=>false}),null);
  fs.writeFileSync(items[2].src,wire.GIF);
  assert.equal(await viewerRequest(options),null);
  await cache.clear();
});

test('with disk caching off QQ receives only an authenticated carrier, never a plaintext file',async t=>{
  const root=temp(t),cache=createImageCache(root),media=createAttachments(root);
  const src=path.join(root,'nt_qq','Pic','Ori','original.gif');
  fs.mkdirSync(path.dirname(src),{recursive:true});
  const body=wire.encryptImage(wire.PNG,key);
  fs.writeFileSync(src,body);
  await cache.configure('off');
  const lookup=(file,peer,existingOnly)=>media.image(file,peer,cfg,cache.forAccount('q',null,{viewer:true,existingOnly}),true);
  const options={items:[{src,width:640,height:480}],index:0,peer:'42',current:()=>true,lookup};
  assert.equal(await lookup(src,'42',true),null);
  assert.ok(await media.image(src,'42',cfg,cache.forAccount('q')));
  const payload=await viewerRequest(options);
  assert.equal(payload.mediaList[0].context.sourcePath,src);
  assert.equal(payload.poster.width,640);
  assert.deepEqual(payload.supportedOperation,[]);
  const view=await media.image(payload.poster.src,'',cfg,cache.forAccount('q'));
  assert.deepEqual(Buffer.from(view.bytes),wire.PNG);
  assert.deepEqual(fs.readFileSync(src),body);
  assert.equal(fs.existsSync(path.join(root,'decryptedImgs')),false);
  await cache.clear();
  assert.equal(await lookup(src,'42',true),null);
  assert.equal((await viewerRequest(options)).mediaList[0].context.sourcePath,src);
  fs.writeFileSync(src,wire.GIF);
  assert.equal(await viewerRequest(options),null);
});
test('a mixed gallery includes only local QQ originals known to belong to the selected conversation',async t=>{
  const dir=temp(t),media=createAttachments(dir);
  const ori=path.join(dir,'nt_qq','nt_data','Pic','2026-12','Ori');
  fs.mkdirSync(ori,{recursive:true});
  const photo=path.join(ori,'visible.png'),unknown=path.join(ori,'unseen.png'),outside=path.join(dir,'other.png');
  const carrier=path.join(ori,'disguised.png');
  for (const file of [photo,unknown,outside]) fs.writeFileSync(file,wire.PNG);
  fs.writeFileSync(carrier,wire.encryptImage(wire.PNG,key));
  media.remember('42',photo);
  media.remember('42',outside);
  media.remember('42',carrier);
  assert.equal(await media.neighbor(photo,'other'),null);
  assert.equal(await media.neighbor(outside,'42'),null);
  assert.equal(await media.neighbor(unknown,'42'),null);
  assert.equal(await media.neighbor(carrier,'42'),null);
  const items=[photo,unknown,'encrypted.gif',outside].map((src,i)=>({src,ordinary:i!==2,width:100,height:80}));
  const options={items,index:2,peer:'42',current:()=>true,
    lookup:(src,peer,existing,ordinary)=>ordinary?media.neighbor(src,peer):{cacheFile:path.join(dir,'verified.png')}};
  const job=await viewerRequest(options);
  assert.equal(job.mediaList.length,2);
  assert.equal(job.index,1);
  assert.equal(job.mediaList[0].context.sourcePath,photo);
  assert.equal(await viewerRequest({...options,index:0}),null);
  media.changeSession();
  assert.equal(await media.neighbor(photo,'42'),null);
});
async function photoDispatch(t,mode,broken='',single=false,imageSummary=defaults.imageSummary) {
  const dir=temp(t), src=path.join(dir,'plain.png');
  fs.writeFileSync(src,wire.PNG);
  const media=createAttachments(dir);
  const main=new EventEmitter(), sender=new EventEmitter(), renderer=new EventEmitter();
  const cfgNow={...cfg,attachmentMode:mode,imageSummary}, store={read:()=>cfgNow};
  sender.id=25;sender.isDestroyed=()=>false;
  sender.send=(name,...args)=>renderer.emit(name,{},...args);
  fakePreload(renderer);
  const imports=[],sent=[];
  let uploads=0;
  let done;
  const completion=new Promise(resolve=>{done=resolve;});
  const blocked=(_evt,_ch,_head,reason)=>done(reason);
  const hook=intercept(store,media,blocked,createCloud({ipcMain:main,store,media,blocked,resolveSender:()=>sender,timeout:1000}));
  renderer.invoke=async()=>{uploads++;return {ok:false};};
  renderer.send=(name,...args)=>{
    if(name==='qwqnt-encrypt-chat:result') {
      main.emit(name,{sender},...args);
      return;
    }
    assert.equal(name,'RM_IPCFROM_RENDERER25');
    const [meta,packet]=args;
    if(packet.cmdName==='nodeIKernelMsgService/copyFileWithDelExifInfo') {
      const original=packet.payload[0].sourcePath;
      const bytes=fs.readFileSync(original);
      assert.ok(wire.decryptImage(bytes,key).equals(wire.PNG));
      const md5=createHash('md5').update(bytes).digest('hex');
      const root=path.join(dir,'nt_qq','nt_data','Pic','2026-12','Ori');
      fs.mkdirSync(root,{recursive:true});
      const newPath=path.join(root,md5+'.gif');
      imports.push(newPath);
      if(broken!=='missing')fs.writeFileSync(newPath,broken==='changed'?wire.GIF:bytes);
      const ack={newPath,md5:broken==='id'?'000':md5};
      renderer.emit('RM_IPCFROM_MAIN25',{}, {callbackId:'unrelated'}, {});
      if(imports.length===1) renderer.emit('RM_IPCFROM_MAIN25',{},meta,ack);
      else renderer.emit('RM_IPCFROM_MAIN2',{},null,null,null,[meta,ack]);
      return;
    }
    assert.equal(packet.cmdName,SEND);
    assert.equal(packet.payload[0].msgElements[0].picElement.summary,cfgNow.imageSummary);
    assert.equal(hook({sender},false,name,args),undefined);
    sent.push(packet.payload[0]);
    done('delivered');
  };
  const pic=()=>({elementType:2,picElement:{picSubType:0,sourcePath:src,fileName:'plain.png',
    summary:'private input',md5HexStr:'stale',fileSize:'13',originImageMd5:'stale',thumbPath:new Map([[0,src]]),sourceUrl:'old'}});
  const original=command(request(single?[pic()]:[pic(),txt('only a test'),pic()]));
  assert.equal(hook({sender},false,'RM_IPCFROM_RENDERER25',original).action,'block');
  const result=await completion;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(uploads,0);
  assert.equal(renderer.listenerCount('RM_IPCFROM_MAIN25'),0);
  assert.equal(renderer.listenerCount('RM_IPCFROM_MAIN2'),0);
  assert.equal(original[1].payload[0].msgElements[0].picElement.sourcePath,src);
  assert.ok(fs.readFileSync(src).equals(wire.PNG));
  if(broken) {
    assert.equal(result,'image-cache');
    assert.equal(sent.length,0);
    if (broken==='missing') {
      const recovered=await media.image(imports[0],'42',cfgNow);
      assert.ok(recovered.localOnly && Buffer.from(recovered.bytes).equals(wire.PNG));
    }
    return;
  }
  assert.equal(result,'delivered');
  assert.equal(new Set(imports).size,single?1:2);
  assert.equal(sent.length,1);
  const [first,text,last]=sent[0].msgElements;
  if (single) assert.equal(sent[0].msgElements.length,1);
  else assert.equal(wire.decryptText(text.textElement.content,key),'only a test');
  for(const [i,item] of (single?[first]:[first,last]).entries()) {
    const pic=item.picElement;
    assert.equal(pic.summary,cfgNow.imageSummary);
    assert.equal(pic.sourcePath,imports[i]);
    assert.equal(pic.fileName,path.basename(imports[i]));
    assert.equal(pic.fileSize,String(fs.statSync(imports[i]).size));
    assert.equal(pic.thumbPath,null);
    assert.ok(!pic.originImageMd5 && !pic.sourceUrl);
    const plain=await media.image(imports[i],'42',cfgNow);
    assert.ok(!plain.localOnly && Buffer.from(plain.bytes).equals(wire.PNG));
    assert.equal(await media.image(imports[i],'other',cfgNow),null);
  }
}
test('native and QLogo file settings both import mixed photos into QQ Ori before a single send',async t=>{
  for (const mode of ['qlogo','native']) await photoDispatch(t,mode);
});
test('single pictures keep [图片] or the chosen custom summary on import and re-dispatch in both modes',async t=>{
  for (const mode of ['qlogo','native']) {
    await photoDispatch(t,mode,'',true);
    await photoDispatch(t,mode,'',true,'自定义测试');
  }
});
test('missing cache, altered bytes and mismatched QQ identifiers never submit a photo',async t=>{
  for (const failure of ['missing','changed','id']) await photoDispatch(t,'native',failure);
});

async function transaction(t,mode) {
  const dir=temp(t), source=path.join(dir,'private-do-not-send.txt');
  const data=Buffer.from('offline-file-payload');
  fs.writeFileSync(source,data);
  const media=createAttachments(dir);
  const main=new EventEmitter(), wc=new EventEmitter(),renderer=new EventEmitter();
  const outcomes=[];
  let resolve, png, invoked=0, exiting=false;
  const complete=new Promise(r=>{resolve=r;});
  wc.id=12;wc.isDestroyed=()=>false;
  wc.send=(name,...args)=>renderer.emit(name,{senderId:0},...args);
  const config={...cfg,attachmentMode:'qlogo'};
  const store={read:()=>config};
  renderer.invoke=async (name,obj)=>{
    assert.equal(name,'qimg-bed:upload-bytes');
    invoked++;
    assert.equal(obj.name,'encrypted.png');
    assert.ok(!Buffer.from(obj.bytes).includes(data));
    assert.ok(!Buffer.from(obj.bytes).includes(Buffer.from(config.encryptionKey)));
    png=Buffer.from(obj.bytes);
    if(mode==='offline')throw new Error('no plugin');
    if(mode==='cancel') config.activeEC=false;
    if(mode==='exit') exiting=true;
    if(mode==='closed') wc.emit('destroyed');
    if(mode==='error') return {ok:false,error:'no'};
    return {ok:true,url:host};
  };
  renderer.send=(channel,...args)=>{
    if(channel==='qwqnt-encrypt-chat:result') {main.emit(channel,{sender:wc},...args);return;}
    if(args[1]?.cmdName==='nodeIKernelMsgService/copyFileWithDelExifInfo'){
      const src=args[1].payload[0].sourcePath;
      const md5=createHash('md5').update(fs.readFileSync(src)).digest('hex');
      const folder=path.join(dir,'nt_qq','nt_data','Pic','2026-12','Ori');
      fs.mkdirSync(folder,{recursive:true});
      const newPath=path.join(folder,md5+'.gif');
      fs.copyFileSync(src,newPath);
      renderer.emit('RM_IPCFROM_MAIN12',{},args[0],{newPath,md5});
      return;
    }
    outcomes.push({channel,args});resolve();
  };
  const api=fakePreload(renderer);
  assert.ok(!api.invoke && !api.send);
  const fetchFn=async()=>new Response(mode==='rewrite'?wire.PNG:png);
  const blocked=(_e,_c,_h,err)=>{outcomes.push({error:err});resolve();};
  const queue=createCloud({ipcMain:main,store,media,resolveSender:()=>wc,blocked,fetchFn,timeout:1000,exiting:()=>exiting});
  const hook=intercept(store,media,blocked,queue);
  const raw=request([txt('offline text'),{elementType:3,fileElement:{fileName:path.basename(source),filePath:source}}]);
  const photoPath=path.join(dir,'test.png');fs.writeFileSync(photoPath,wire.PNG);
  raw.msgElements.push({elementType:2,picElement:{sourcePath:photoPath}});
  const commandArgs=command(raw);
  assert.deepEqual(hook({sender:wc},false,'RM_IPCFROM_RENDERER12',commandArgs),{action:'block'});
  await complete;
  assert.equal(invoked,1);
  assert.equal(outcomes.length,1);
  if(mode!=='pass') return outcomes[0].error;
  const {channel,args}=outcomes[0];
  assert.equal(channel,'RM_IPCFROM_RENDERER12');
  assert.equal(args[0].callbackId,'fixture');
  const hidden=JSON.stringify(args);
  for (const avoid of ['private-do-not-send','offline text','offline-file-payload',host,config.encryptionKey]) assert.ok(!hidden.includes(avoid));
  const encryptedImage=args[1].payload[0].msgElements[2].picElement;
  const firstPath=encryptedImage.sourcePath;
  assert.notEqual(firstPath,photoPath);
  assert.equal(hook({sender:wc},false,channel,args),undefined);
  assert.equal(args[1].payload[0].msgElements[2].picElement.sourcePath,firstPath);
  assert.ok(wire.decryptImage(fs.readFileSync(firstPath),key).equals(wire.PNG));
  const [text,card]=args[1].payload[0].msgElements;
  assert.equal(wire.decryptText(text.textElement.content,key),'offline text');
  const metadata=wire.decryptText(card.textElement.content,key);
  assert.equal(metadata.includes('encryptionKey'),false);
  const info=wire.oldFileInfo(metadata);
  const restored=wire.decryptFile(await carrier.downloadVerified(info,fetchFn),key);
  assert.equal(restored.name,path.basename(source));
  assert.deepEqual(restored.data,data);
  return 'delivered';
}
test('QLogo-Img preload handshake blocks the initial send and submits exactly one encrypted replacement',async t=>{
  assert.equal(await transaction(t,'pass'),'delivered');
});
test('missing QLogo-Img, failed upload, CDN rewrite and mid-flight toggles do not send original data',async t=>{
  for (const [mode,reason] of [['offline','cloud-upload'],['error','cloud-upload'],['rewrite','cloud-modified'],['cancel','cloud-changed'],['exit','cloud-changed'],['closed','cloud-closed']]) {
    assert.equal(await transaction(t,mode),reason);
  }
});
test('native QwQNT main registration protects defaults, settings, app routes and IPC failure replies',async t=>{
  const root=temp(t);
  const data=path.join(root,'data'),folder=path.join(data,'qwqnt-encrypt-chat','decryptedImgs');
  const main=new EventEmitter(), ipc={};
  const methods=new Map();
  main.handle=(name,cb)=>methods.set(name,cb);
  ipc.interceptIpcReceive=cb=>ipc.hook=cb;
  ipc.onIpcSendEvents=(_n,cb)=>ipc.login=cb;
  ipc.onIpcSend=cb=>ipc.onMessage=cb;
  const moduleObject={exports:{}};
  const code=fs.readFileSync(path.join(__dirname,'../src/main.cjs'),'utf8');
  const scope={module:moduleObject,require:name=>name==='electron'?{ipcMain:main,safeStorage:fakeStorage,app:{isReady:()=>true,on:()=>{}}}:name.startsWith('./')?require('../src/'+name.slice(2)):require(name),
    qwqnt:{framework:{paths:{configs:root,data},plugins:{}}},IpcInterceptor:ipc,
    Buffer,URL,Symbol};
  vm.runInNewContext(code,scope);
  moduleObject.exports.onLoad();
  const keyName=Symbol.for('qwqnt-encrypt-chat.enabled');
  assert.equal(scope[keyName](),false);
  const call=(route,method,...args)=>{
    const sender=new EventEmitter();
    sender.id=8;sender.isDestroyed=()=>false;sender.send=()=>{};
    sender.getURL=()=>route;
    return methods.get('qwqnt-encrypt-chat:'+method)({sender},...args);
  };
  const origin='app://./renderer/index.html#/';
  assert.equal((await call(origin+'main/message','state')).value.attachmentMode,'native');
  assert.equal((await call(origin+'setting/settings/common','settings')).value.hasQLogo,false);
  scope.qwqnt.framework.plugins['qwqnt-qimg-bed']={};
  assert.equal((await call(origin+'main/message','state')).value.attachmentMode,'qlogo');
  assert.equal((await call(origin+'setting/settings/common','settings')).value.hasQLogo,true);
  delete scope.qwqnt.framework.plugins['qwqnt-qimg-bed'];
  assert.equal((await call(origin+'main/message','state')).value.attachmentMode,'native');
  assert.ok((await call('https://other.invalid/renderer/index.html#/setting','settings')).error);
  assert.ok((await call('https://other.invalid/renderer/index.html#/setting','defaultKey',0)).error);
  assert.ok((await call(origin+'main/message','defaultKey',0)).error);
  assert.equal((await call(origin+'setting/settings/common','defaultKey',0)).value,'Sylphiette·Greyrat');
  const owner=new EventEmitter();
  owner.getURL=()=>origin+'setting/settings/common';
  owner.mainFrame={};
  assert.ok((await methods.get('qwqnt-encrypt-chat:defaultKey')({sender:owner,senderFrame:{}},0)).error);
  assert.ok((await call(origin+'main/message','save',cfg,0)).error);
  const response=await call(origin+'setting/settings/common','save',cfg,0);
  assert.ok(response.value.activeEC);
  assert.ok(!JSON.stringify(response).includes(cfg.encryptionKey));
  assert.ok(!JSON.stringify(await call(origin+'main/message','state')).includes(cfg.encryptionKey));
  assert.ok(!JSON.stringify(await call(origin+'setting/settings/common','settings')).includes(cfg.encryptionKey));
  assert.ok((await call(origin+'setting/settings/common','defaultKey',0)).error);
  assert.equal((await call(origin+'setting/settings/common','defaultKey',response.value.rev)).value,cfg.encryptionKey);
  const peerKey=cfg.independentKeyList[0].key;
  assert.deepEqual((await call(origin+'setting/settings/common','independentKeys',response.value.rev,['42'])).value,[peerKey]);
  for(const route of ['chat','record','image-viewer','main/message']) {
    assert.ok((await call(origin+route,'independentKeys',response.value.rev,['42'])).error);
  }
  assert.ok((await methods.get('qwqnt-encrypt-chat:independentKeys')({sender:owner,senderFrame:{}},response.value.rev,['42'])).error);
  assert.ok(!JSON.stringify(await call(origin+'setting/settings/common','settings')).includes(peerKey));
  assert.ok((await call(origin+'chat','defaultKey',response.value.rev)).error);
  assert.equal(scope[keyName](),true);
  const content=wire.encryptText('private test',key,'Neko');
  assert.equal((await call(origin+'main/message','text',content,'42')).value.text,'private test');
  assert.equal(fs.existsSync(data),false); // No text cache, even when disk caching is on.
  const picture=path.join(root,'nt_qq','Pic','Ori','example.gif');
  fs.mkdirSync(path.dirname(picture),{recursive:true});
  fs.writeFileSync(picture,wire.encryptImage(wire.PNG,key));
  let current=response.value;
  for (const defaultDecrypt of [false,true]) {
    for (const activeEC of [false,true]) {
      const patch={activeEC,defaultDecrypt};
      current=(await call(origin+'setting/settings/common','save',patch,current.rev)).value;
      const enabled=activeEC || defaultDecrypt;
      assert.equal(current.autoDecrypt,enabled);
      assert.equal(scope[keyName](),activeEC);
      const text=(await call(origin+'main/message','text',content,'42')).value;
      assert.equal(text?.text,enabled?'private test':undefined);
      const photo=(await call(origin+'main/message','image',picture,'42')).value;
      assert.equal(photo?.mime,enabled?'image/png':undefined);
      const items=[{src:picture,width:320,height:210}];
      const viewer=(await call(origin+'main/message','viewer',items,0,'42',current.keyRev)).value;
      assert.equal(viewer?.payload?.poster?.width,enabled?320:undefined);
      assert.equal((await call(origin+'main/message','viewer',items,0,'42',-1)).value,null);
      assert.ok((await call(origin+'setting','viewer',items,0,'42',current.keyRev)).error);
      assert.equal(fs.existsSync(folder) && fs.readdirSync(folder).length>0,enabled);
    }
  }
  assert.deepEqual(fs.readdirSync(path.dirname(folder)),['decryptedImgs']);
  assert.ok((await call(origin+'main/message','clearCache')).error);
  assert.equal((await call(origin+'setting/settings/common','clearCache')).value,true);
  assert.deepEqual(fs.readdirSync(folder),[]);
  await call(origin+'main/message','image',picture,'42');
  assert.equal(fs.readdirSync(folder).length,1);
  current=(await call(origin+'setting/settings/common','save',{cacheMode:'off'},current.rev)).value;
  assert.deepEqual(fs.readdirSync(folder),[]);
  assert.equal((await call(origin+'main/message','image',picture,'42')).value.mime,'image/png');
  assert.deepEqual(fs.readdirSync(folder),[]);
  ipc.login('',{},{payload:{uid:'other-session'}});
  assert.equal((await call(origin+'main/message','state')).value.keyRev,current.keyRev+1);
  await call(origin+'setting/settings/common','clearCache');
  const replies=[],sender={id:2,isDestroyed:()=>false,send:(...args)=>replies.push(args)};
  assert.equal(ipc.hook({sender},false,'RM_IPCFROM_RENDERER2',command(request([{elementType:45}]))).action,'block');
  assert.equal(replies.at(-1)[0],'RM_IPCFROM_MAIN2');
  assert.equal(replies.at(-1)[2].result,-1);
});

test('a pre-ready query does not lock out the vault when Electron finishes initializing',t=>{
  const file=path.join(temp(t),'config.json');
  createSettings(file,fakeStorage).save(cfg,0);
  let ready=false;
  const state=createSettings(file,fakeStorage,()=>ready);
  assert.equal(state.view().activeEC,true);
  assert.equal(state.read().encryptionKey,'');
  assert.throws(()=>state.defaultKey(0),/store-locked/);
  ready=true;
  assert.equal(state.read().encryptionKey,cfg.encryptionKey);
  assert.equal(state.view().locked,false);
});
