'use strict';
// Optional UI regression test. Uses a throwaway Playwright browser and no QQ account, secrets, or network.
const { chromium }=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const pkg=require('../package.json');
const {defaults,apply}=require('../src/settings.cjs');
const wire=require('../src/codec.cjs');
const carrier=require('../src/carrier.cjs');
const id=pkg.name;
const js=fs.readFileSync(path.join(__dirname,'../src/renderer.js'),'utf8');
const rendered='(() => { const __self=qwqnt.framework.plugins['+JSON.stringify(id)+'];\n'+js+'\n})();';

async function hakoSettings(browser,entry) {
  const page=await browser.newPage({viewport:{width:420,height:860}});
  const errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.abort());
  await page.setContent('<!doctype html><div class="setting-tab"><div class="nav-bar"><div class="nav-item"><i class="q-icon"></i><span class="name">QQ</span></div></div></div><main class="setting-main"><div class="setting-title"></div><div class="setting-main__content"><div class="q-scroll-view"></div></div></main>');
  const versionPage=path.resolve(path.dirname(entry),'../pages/settings.html');
  const versionHTML=fs.existsSync(versionPage)?fs.readFileSync(versionPage,'utf8'):'';
  await page.evaluate(({meta,initial,versionHTML})=>{
    location.hash='#/setting/settings/common';
    window.handlers=[];
    window.RendererEvents={onSettingsWindowCreated:fn=>handlers.push(fn),onMessageWindowCreated:()=>{}};
    window.qwqnt={framework:{plugins:{[meta.name]:{meta:{packageJson:meta,path:'/plugin'}}},
      protocol:{pathToStorageUrl:p=>p.endsWith('settings.html')?'data:text/html;charset=utf-8,'+encodeURIComponent(versionHTML):'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='}}};
    window.Hako={parsePath:async()=>'/icon.png',getVersions:async()=>({electron:'37',chromium:'138',nodejs:'22'})};
    const {encryptionKey,...options}=initial;
    window.keyReads=0;window.peerReads=0;
    window.qwqntEncryptChat={
      settings:async()=>({...options,attachmentMode:'native',hasQLogo:false,available:true,usingBuiltinKey:true,rev:0,
        independentKeyList:[{note:'群聊示例',id:'123456'},{note:'好友示例',id:'u_demo'}]}),
      defaultKey:async()=>{keyReads++;return encryptionKey;},
      independentKeys:async(rev,ids)=>{peerReads++;return ids.map(id=>'fixture-'+id);}
    };
  },{meta:pkg,initial:defaults,versionHTML});
  await page.addScriptTag({content:'(()=>{const __self={meta:{path:"/hako"}};'+fs.readFileSync(entry,'utf8')+'\n})();'});
  await page.addScriptTag({content:rendered});
  await page.evaluate(()=>handlers.forEach(fn=>fn()));
  const tab=page.locator('[data-name="qwqnt-encrypt-chat"]');
  await tab.waitFor();
  assert.equal(await page.evaluate(()=>window.keyReads),0);
  assert.equal(await page.evaluate(()=>window.peerReads),0);
  await tab.click();
  await page.locator('input[name=imageSummary]').waitFor();
  const transport=page.locator('select[name=attachmentMode]');
  assert.equal(await transport.inputValue(),'native');
  assert.ok(await transport.isDisabled());
  assert.ok(await transport.locator('[value=qlogo]').isDisabled());
  assert.match(await page.locator('#cloudStatus').textContent(),/自动使用 QQ 原生附件/);
  assert.equal(await page.locator('input[name=imageSummary]').inputValue(),'[图片]');
  assert.ok(await page.getByLabel('默认解密').isChecked());
  assert.equal(await page.locator('select[name=cacheMode]').inputValue(),'session');
  const key=page.locator('#defaultKey');
  await page.locator('#defaultKey:enabled').waitFor();
  assert.equal(await key.getAttribute('type'),'password');
  assert.equal(await key.inputValue(),'Sylphiette·Greyrat');
  const peers=page.locator('.key .password input');
  const eyes=page.locator('.key .password button');
  assert.deepEqual(await peers.evaluateAll(nodes=>nodes.map(n=>[n.type,n.value])),[['password','fixture-123456'],['password','fixture-u_demo']]);
  await eyes.nth(1).click();
  assert.equal(await peers.first().getAttribute('type'),'password');
  assert.equal(await peers.nth(1).getAttribute('type'),'text');
  assert.equal(await key.getAttribute('type'),'password');
  await page.locator('#toggleKey').click();
  assert.equal(await key.getAttribute('type'),'text');
  await page.locator('.setting-tab .nav-bar:not(.qwqnt) .nav-item').first().click();
  await page.locator('#defaultKey:disabled').waitFor({state:'attached'});
  assert.equal(await key.inputValue(),'');
  assert.deepEqual(await peers.evaluateAll(nodes=>nodes.map(n=>[n.type,n.value])),[['password',''],['password','']]);
  assert.equal(await key.getAttribute('type'),'password');
  await tab.click();
  await page.locator('#defaultKey:enabled').waitFor();
  assert.equal(await key.inputValue(),'Sylphiette·Greyrat');
  assert.equal(await key.getAttribute('type'),'password');
  assert.equal(await page.evaluate(()=>window.keyReads),2);
  assert.equal(await page.evaluate(()=>window.peerReads),2);
  assert.deepEqual(await peers.evaluateAll(nodes=>nodes.map(n=>[n.type,n.value])),[['password','fixture-123456'],['password','fixture-u_demo']]);
  if (process.env.QEC_SNAPSHOT) await page.screenshot({path:path.join(process.env.QEC_SNAPSHOT,'peer-settings.png'),fullPage:true});
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Hako registration, lazy key loading and remasking on tab change passed.');
}

async function picturesOnly(page) {
  await page.evaluate(()=>{
    document.querySelector('.ml-item').innerHTML=['self','others'].map(side=>
      '<div class="message"><div class="msg-content-container container--'+side+'"><div class="message-content">'+
      '<div class="pic-element"><img class="image-content" data-path="single-'+side+'.gif"></div></div></div></div>').join('');
    for (const node of document.querySelectorAll('.message')) node.__VUE__=[{props:{peerUid:'123456'}}];
  });
  await page.waitForFunction(()=>document.querySelectorAll('.qec-photo').length===2);
  const glow=()=>page.locator('.msg-content-container').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).boxShadow));
  assert.ok((await glow()).every(shadow=>shadow.includes('196, 45, 119')));
  const innerEdges=()=>page.locator('.qec-photo,.qec-photo-wrap,.qec-photo-wrap .qec-meta').evaluateAll(nodes=>nodes.filter(n=>{
    const style=getComputedStyle(n);
    return style.boxShadow!=='none' || style.outlineStyle!=='none' || style.borderWidth!=='0px';
  }).map(n=>n.className));
  assert.deepEqual(await innerEdges(),[]);
  await page.keyboard.press('Tab');
  await page.locator('.container--self .qec-photo').focus();
  assert.deepEqual(await innerEdges(),[]);
  const before=await page.evaluate(()=>stats.images);
  await page.evaluate(()=>window.setTheme('#0ca569'));
  assert.ok((await glow()).every(shadow=>shadow.includes('12, 165, 105')));
  assert.equal(await page.evaluate(()=>stats.images),before);
  await page.evaluate(()=>{
    window.nativeCalls=[];
    window.qwqntEncryptChat.openImages=async(items,index,peer,keyRev)=>{
      nativeCalls.push({items,index,peer,keyRev});return true;
    };
  });
  await page.locator('.container--others .qec-photo').click();
  await page.waitForFunction(()=>nativeCalls.length===1);
  const call=await page.evaluate(()=>nativeCalls[0]);
  assert.equal(call.index,1);
  assert.equal(call.peer,'123456');
  assert.deepEqual(call.items.map(i=>i.src),['single-self.gif','single-others.gif']);
  assert.ok(call.items.every(i=>i.width===1 && i.height===1));
  assert.equal(await page.locator('dialog.qec-preview').count(),0);
  await page.evaluate(async()=>{
    const first=document.querySelector('.ml-item .message');
    for(const peer of ['123456','other']) {
      const msg=document.createElement('div');
      msg.className='message ordinary-test';
      msg.__VUE__=[{props:{peerUid:peer}}];
      msg.innerHTML='<div class="pic-element"><img class="image-content" data-path="'+peer+'.png" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></div>';
      first.after(msg);
      await msg.querySelector('img').decode();
    }
  });
  await page.locator('.container--others .qec-photo').click();
  await page.waitForFunction(()=>nativeCalls.length===2);
  assert.deepEqual(await page.evaluate(()=>nativeCalls[1].items.map(i=>[i.src,i.ordinary])),
    [['single-self.gif',false],['123456.png',true],['single-others.gif',false]]);
  assert.equal(await page.evaluate(()=>nativeCalls[1].index),2);
  await page.evaluate(()=>document.querySelectorAll('.ordinary-test').forEach(n=>n.remove()));
  await page.evaluate(()=>update({cacheMode:'off'}));
  await page.locator('.container--self .qec-photo').press('Enter');
  await page.waitForFunction(()=>nativeCalls.length===3);
  assert.equal(await page.evaluate(()=>nativeCalls[2].index),0);
  assert.equal(await page.locator('dialog.qec-preview').count(),0);
  await page.evaluate(()=>{window.qwqntEncryptChat.openImages=async()=>false;});
  await page.locator('.container--self .qec-photo').click();
  await page.locator('dialog.qec-preview').waitFor();
  await page.evaluate(()=>update({activeEC:false,defaultDecrypt:false}));
  await page.locator('dialog.qec-preview').waitFor({state:'detached'});
  assert.equal(await page.locator('[data-qec-result],[data-qec-hidden]').count(),0);
  assert.deepEqual(await glow(),['none','none']);
  await page.evaluate(()=>update({activeEC:true,defaultDecrypt:false}));
  await page.waitForFunction(()=>document.querySelectorAll('.qec-photo').length===2);
  assert.equal(await page.evaluate(()=>stats.images),before+2);
  await page.evaluate(()=>update({defaultDecrypt:true}));
  await page.evaluate(()=>update({activeEC:false}));
  assert.equal(await page.evaluate(()=>stats.images),before+2);
  await page.locator('.container--self img.image-content').evaluate(e=>e.dataset.path='missing.gif');
  await page.waitForFunction(n=>stats.images>n,before+2);
  await page.locator('.container--self .qec-photo').waitFor({state:'detached'});
  assert.equal((await glow())[0],'none');
  await page.evaluate(()=>{window.downloaded=true;window.dispatchEvent(new Event('focus'));});
  await page.locator('.container--self .qec-photo').waitFor();
  assert.match((await glow())[0],/12, 165, 105/);
  await page.locator('.container--self img.image-content').evaluate(e=>e.dataset.path='large.gif');
  await page.waitForFunction(()=>stats.byteRetry && document.querySelector('.container--self .qec-photo')?.src.startsWith('blob:'));
  assert.match((await glow())[0],/12, 165, 105/);
  // A standalone viewer has no message bubble. Put the only ring around the caption and image.
  await page.evaluate(()=>{
    const viewer=document.createElement('div');
    viewer.className='main-area__image';
    viewer.innerHTML='<img data-path="standalone.gif">';
    document.querySelector('.aio').append(viewer);
  });
  await page.locator('.main-area__image .qec-photo').waitFor();
  assert.match(await page.locator('.main-area__image .qec-photo-wrap').evaluate(n=>getComputedStyle(n).boxShadow),/12, 165, 105/);
  assert.equal(await page.locator('.main-area__image .qec-photo').evaluate(n=>getComputedStyle(n).outlineStyle),'none');
  await page.locator('.main-area__image').evaluate(n=>n.remove());
}

async function inViewer(page) {
  await page.evaluate(async()=>{
    window.update({activeEC:true,cacheMode:'off'});
    const canvas=document.createElement('canvas');
    canvas.width=244;canvas.height=152;
    const bytes=new Uint8Array(await (await new Promise(resolve=>canvas.toBlob(resolve))).arrayBuffer());
    window.qwqntEncryptChat.image=async src=>src.endsWith('.gif')?{bytes,mime:'image/png'}:null;
    const initial='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    document.querySelector('#app').innerHTML='<div class="main-area"><div class="main-area__image-wrap"><img class="main-area__image" data-path="carrier.gif"></div></div>';
    const area=document.querySelector('.main-area');
    window.viewerState={appImgSrc:initial,imageOriginSize:{width:1,height:1},imageViewSize:{width:1,height:1},initScale:1,curScale:1};
    area.__VUE__=[{type:{name:'ImageViewer'},setupState:viewerState}];
    window.viewerNode=area.querySelector('img');
    viewerNode.src=initial;
    location.hash='#/image-viewer';
  });
  await page.waitForFunction(()=>viewerNode.src.startsWith('blob:') && viewerNode.naturalWidth===244);
  assert.deepEqual(await page.evaluate(()=>viewerState.imageOriginSize),{width:244,height:152});
  assert.ok(await page.evaluate(()=>viewerState.appImgSrc===viewerNode.src && viewerState.imageViewSize.width===244));
  assert.equal(await page.locator('.qec-photo,dialog.qec-preview,[data-qec-result]').count(),0);
  await page.evaluate(()=>{
    viewerState.appImgSrc='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    viewerNode.setAttribute('data-path','normal.png');
    viewerNode.src=viewerState.appImgSrc;
  });
  await page.waitForFunction(()=>viewerNode.naturalWidth===1 && !viewerNode.src.startsWith('blob:'));
  await page.evaluate(()=>viewerNode.setAttribute('data-path','next.gif'));
  await page.waitForFunction(()=>viewerNode.src.startsWith('blob:') && viewerNode.naturalWidth===244);
  await page.evaluate(()=>window.update({activeEC:false,defaultDecrypt:false}));
  await page.waitForFunction(()=>!viewerNode.src.startsWith('blob:') && viewerNode.naturalWidth===1);
  assert.ok(await page.evaluate(()=>viewerNode.isConnected && document.querySelector('.main-area__image')===viewerNode));
}

async function switching(page) {
  await page.evaluate(()=>{
    const api=window.qwqntEncryptChat, picture=api.image;
    const counts=window.calls={text:0,image:0,activeText:0,activeImage:0,maxText:0,maxImage:0};
    const pause=()=>new Promise(resolve=>setTimeout(resolve,5));
    api.text=async (s,peer)=>{
      counts.text++;
      counts.maxText=Math.max(counts.maxText,++counts.activeText);
      await pause();
      counts.activeText--;
      return {text:peer+'-'+s.slice(65)};
    };
    api.image=async (raw,peer)=>{
      counts.image++;
      counts.maxImage=Math.max(counts.maxImage,++counts.activeImage);
      await pause();
      counts.activeImage--;
      return picture(raw,peer);
    };
    window.mount=(peer,small=false)=>{
      const list=document.querySelector('.ml-item');
      const copy=document.createDocumentFragment();
      for(let i=0;i<(small?2:108);i++){
        const msg=document.createElement('div');
        msg.className='message';
        msg.__VUE__=[{props:{msgRecord:{peerUid:peer}}}];
        const image=small?i===1:i>=96;
        const body=image?'<div class="pic-element"><img class="image-content" data-path="'+(small?96:i).toString(16).padStart(32,'0')+'.gif"></div>':
          '<span class="text-element"><span class="text-normal">'+('\ufe0a'.repeat(65))+(i===1?0:i)+'</span></span>';
        msg.innerHTML='<div class="msg-content-container"><div class="message-content">'+body+'</div></div>';
        copy.append(msg);
      }
      list.replaceChildren(copy);
    };
    mount('A');
  });
  const ready=()=>page.waitForFunction(()=>document.querySelectorAll('.qec-photo').length===12 &&
    document.querySelectorAll('.qec-text').length===96);
  const totals=()=>page.evaluate(()=>[calls.text,calls.image]);
  await ready();
  assert.deepEqual(await totals(),[95,12]); // Two simultaneous copies of the same text.
  assert.ok(await page.evaluate(()=>calls.maxText<=16 && calls.maxImage<=2));
  await page.evaluate(()=>mount('B',true));
  await page.waitForFunction(()=>document.querySelector('.qec-text')?.textContent.startsWith('B-0') &&
    document.querySelectorAll('.qec-photo').length===1);
  assert.deepEqual(await totals(),[96,13]);
  await page.evaluate(()=>mount('A'));
  await ready();
  assert.ok((await page.locator('.qec-text').first().textContent()).startsWith('A-0'));
  assert.deepEqual(await totals(),[96,13]);
  console.log('Switch A → B → A, 96 text and 12 image nodes. Extra decryption requests on return: 0.');
  await page.evaluate(()=>{window.clearResults();mount('A',true);});
  await page.waitForFunction(()=>document.querySelectorAll('[data-qec-result]').length===2);
  assert.deepEqual(await totals(),[97,14]);
  await page.evaluate(()=>update({keyRev:1}));
  await page.waitForFunction(()=>document.querySelectorAll('[data-qec-result]').length===2);
  assert.deepEqual(await totals(),[98,15]);
  // Fill past both per-window entry limits. The oldest text and picture must be fetched again.
  for(const peer of ['D','E','F']) {
    await page.evaluate(p=>mount(p),peer);
    await ready();
  }
  const previous=await totals();
  await page.evaluate(()=>mount('A',true));
  await page.waitForFunction(()=>document.querySelectorAll('[data-qec-result]').length===2);
  assert.deepEqual(await totals(),previous.map(n=>n+1));
  await page.evaluate(()=>{mount('C');});
  await page.waitForFunction(()=>calls.activeText>0 || calls.activeImage>0);
  await page.evaluate(()=>update({activeEC:false,defaultDecrypt:false}));
  await page.waitForFunction(()=>!calls.activeText && !calls.activeImage);
  assert.equal(await page.locator('[data-qec-result],[data-qec-hidden]').count(),0);
}

(async()=>{
  const options={headless:true};
  if (process.env.QEC_TEST_BROWSER) options.executablePath=process.env.QEC_TEST_BROWSER;
  const browser=await chromium.launch(options);
  let cases=0;
  try {
    if(process.env.QWQNT_HAKO_RENDERER) await hakoSettings(browser,process.env.QWQNT_HAKO_RENDERER);
    for(const theme of ['dark','light'])for(const width of [360,760]) {
      const page=await browser.newPage({colorScheme:theme,viewport:{width,height:860}});
      page.setDefaultTimeout(5000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',route=>route.abort());
      const envelope=wire.encryptFile(Buffer.alloc(width*35,87),'offline-data.bin',require('node:crypto').randomBytes(32));
      const png=carrier.toPNG(envelope);
      const reencoded=await page.evaluate(async raw=>{
        const blob=new Blob([Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0))],{type:'image/png'});
        const img=await createImageBitmap(blob);
        const canvas=new OffscreenCanvas(img.width,img.height);
        canvas.getContext('2d').drawImage(img,0,0);
        return [...new Uint8Array(await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer())];
      },png.toString('base64'));
      assert.ok(carrier.fromPNG(Buffer.from(reencoded)).equals(envelope));
      await page.setContent('<!doctype html><style>body{font-family:system-ui;color-scheme:light dark;background:Canvas;color:CanvasText}.message{padding:8px;background:#8882}.chat-input-area{height:110px}</style><div id="app"><div id="view"></div></div>');
      await page.exposeFunction('normalizeSummary',imageSummary=>apply(defaults,{imageSummary}).imageSummary);
      await page.evaluate(({meta,initial})=>{
        location.hash='#/blank';
        window.qwqnt={framework:{plugins:{[meta.name]:{meta:{packageJson:meta}}}}};
        const {encryptionKey:builtin,...options}=initial;
        let savedKey=builtin, savedPeers=new Map();
        let state={...options,attachmentMode:'qlogo',autoDecrypt:true,keyRev:0,hasQLogo:true,available:true,hasGlobalKey:true,usingBuiltinKey:true,rev:0};
        window.update=patch=>{
          state={...state,...patch,rev:state.rev+1};
          state.autoDecrypt=state.activeEC || state.defaultDecrypt;
          window.change?.(state);
          return state;
        };
        window.setTheme=mainColor=>update({mainColor});
        window.stats={registered:0,messages:0,images:0,toggled:0,cleared:0,opened:false,saved:false};
        window.PluginSettings={renderer:{registerPluginSettings:async p=>{if(p.name!==meta.name)throw new Error('meta');stats.registered++;return document.getElementById('view');}}};
        window.RendererEvents={onSettingsWindowCreated:fn=>{window.ready=fn;}};
        window.qwqntEncryptChat={
          state:async()=>state,
          settings:async()=>state,
          defaultKey:async rev=>{
            if(rev!==state.rev)throw new Error('stale');
            return savedKey;
          },
          independentKeys:async (rev,ids)=>{
            if(rev!==state.rev)throw new Error('stale');
            return ids.map(id=>savedPeers.get(id));
          },
          save:async(patch,rev)=>{
            if(rev!==state.rev)throw new Error('stale');
            stats.keySubmitted=Object.hasOwn(patch,'encryptionKey');
            if (stats.keySubmitted) savedKey=patch.encryptionKey.trim();
            stats.peerSubmitted=patch.independentKeyList.filter(row=>row.key).map(row=>row.id);
            savedPeers=new Map(patch.independentKeyList.map(row=>[row.id,row.key?.trim()||savedPeers.get(row.id)]));
            const imageSummary=await window.normalizeSummary(patch.imageSummary);
            return update({...patch,imageSummary,usingBuiltinKey:savedKey===builtin,encryptionKey:undefined,independentKeyList:patch.independentKeyList.map(({id,note})=>({id,note}))});
          },
          toggle:async()=>{stats.toggled++;return update({activeEC:!state.activeEC});},
          clearCache:async()=>{stats.cleared++;window.clearResults?.();},
          onClearCache:cb=>{window.clearResults=cb;},
          onChange:cb=>{window.change=cb;},onError:()=>{},onProgress:()=>{},
          openFile:async p=>{stats.opened=p;return true;},
          saveCloud:async (raw,peer)=>{stats.saved=[raw.endsWith('file'),peer];return true;},
          text:async (s,p)=>{
            if(p!=='123456')throw Error('wrong peer');
            stats.messages++;
            if(s.endsWith('file')) return {file:{name:'fixture.txt',size:100,cloud:true}};
            if(s.endsWith('wait')) {await new Promise(resolve=>setTimeout(resolve,65));}
            return {text:'<img onerror=alert(1)> & **test** https://example.invalid/'};
          },
          image:async (raw,peer,bytesOnly)=>{
            stats.images++;
            if(raw==='missing.gif' && !window.downloaded)return null;
            if(raw==='large.gif' && !bytesOnly)return {cacheUrl:'storage://data/not-available.png',mime:'image/png'};
            if(raw==='large.gif') stats.byteRetry=true;
            return {bytes:Uint8Array.from(atob('R0lGODdhAQABAIABAP///wAAACwAAAAAAQABAAACAkQBADs='),c=>c.charCodeAt(0)),mime:'image/gif'};
          }
        };
      },{meta:pkg,initial:defaults});
      await page.addScriptTag({content:rendered});
      await page.evaluate(()=>{location.hash='#/setting/settings/common';});
      await page.locator('select[name=attachmentMode]').waitFor();
      await page.evaluate(()=>window.ready());
      assert.equal(await page.evaluate(()=>stats.registered),1);
      assert.equal(await page.locator('select[name=attachmentMode]').inputValue(),'qlogo');
      assert.ok(await page.locator('select[name=attachmentMode]').isEnabled());
      assert.match(await page.locator('#cloudStatus').textContent(),/默认使用图床/);
      assert.equal(await page.locator('select[name=cacheMode]').inputValue(),'session');
      assert.equal(await page.locator('input[name=imageSummary]').inputValue(),'[图片]');
      assert.ok(await page.getByLabel('默认解密').isChecked());
      const key=page.getByLabel('默认密钥',{exact:true});
      const eye=page.locator('#toggleKey');
      await page.locator('#defaultKey:enabled').waitFor();
      assert.equal(await key.getAttribute('type'),'password');
      assert.equal(await key.inputValue(),'Sylphiette·Greyrat');
      assert.equal(await eye.getAttribute('aria-pressed'),'false');
      assert.equal(await page.locator('[name=clearGlobalKey]').count(),0);
      const fieldBox=await key.boundingBox(),eyeBox=await eye.boundingBox();
      assert.ok(eyeBox.x>fieldBox.x+fieldBox.width*.6 && eyeBox.x+eyeBox.width<=fieldBox.x+fieldBox.width);
      if(process.env.QEC_SNAPSHOT)await page.screenshot({path:path.join(process.env.QEC_SNAPSHOT,theme+'-'+width+'.png'),fullPage:true});
      await page.getByRole('button',{name:'显示默认密钥'}).click();
      assert.equal(await key.getAttribute('type'),'text');
      assert.equal(await key.inputValue(),'Sylphiette·Greyrat');
      await page.getByRole('button',{name:'隐藏默认密钥'}).click();
      assert.equal(await key.getAttribute('type'),'password');
      await key.fill('pending edit');
      await eye.click();
      assert.equal(await key.inputValue(),'pending edit');
      await page.locator('#reload').click();
      await page.waitForFunction(()=>document.querySelector('#view section').shadowRoot.querySelector('#defaultKey').value==='Sylphiette·Greyrat');
      assert.equal(await key.getAttribute('type'),'password');
      await key.fill('  ');
      assert.equal(await key.evaluate(e=>e.checkValidity()),false);
      await page.getByLabel('默认解密').uncheck();
      await page.locator('input[name=imageSummary]').fill('自定义测试');
      await page.locator('select[name=cacheMode]').selectOption('week');
      await page.getByRole('button',{name:'清空缓存'}).click();
      assert.equal(await page.evaluate(()=>stats.cleared),1);
      await page.locator('select[name=attachmentMode]').selectOption('native');
      assert.match(await page.locator('#cloudStatus').textContent(),/已选择 QQ 原生附件/);
      await key.fill('offline-test-only');
      await eye.click();
      assert.equal(await key.getAttribute('type'),'text');
      assert.equal(await key.inputValue(),'offline-test-only');
      await page.locator('#add').click();
      await page.locator('input[placeholder="群号或 UID"]').fill('123456');
      const peerField=page.locator('input[placeholder="独立密钥"]');
      const peerEye=page.locator('.key .password button');
      await peerField.fill('peer-fixture');
      await peerEye.click();
      assert.equal(await peerField.getAttribute('type'),'text');
      await page.locator('input[placeholder="备注"]').fill('"><img src=x>');
      await page.locator('button[type=submit]').click();
      await page.waitForFunction(()=>document.querySelector('#view section').shadowRoot.querySelector('#storage').textContent==='已保存默认密钥');
      await page.locator('#defaultKey:enabled').waitFor();
      assert.equal(await page.evaluate(()=>stats.keySubmitted),true);
      assert.equal(await key.getAttribute('type'),'password');
      assert.equal(await key.inputValue(),'offline-test-only');
      assert.equal(await peerField.inputValue(),'peer-fixture');
      assert.equal(await peerField.getAttribute('type'),'password');
      await peerEye.click();
      assert.equal(await peerField.getAttribute('type'),'text');
      assert.equal(await key.getAttribute('type'),'password');
      await peerField.fill('changed-fixture');
      await page.locator('button[type=submit]').click();
      await page.waitForFunction(()=>document.querySelector('#view section').shadowRoot.querySelector('.key .password input').type==='password');
      await page.locator('.key .password input:enabled').waitFor();
      assert.equal(await peerField.inputValue(),'changed-fixture');
      assert.deepEqual(await page.evaluate(()=>stats.peerSubmitted),['123456']);
      await peerEye.click();
      await peerField.fill('unsaved-draft');
      await eye.click();
      assert.equal(await key.inputValue(),'offline-test-only');
      await key.evaluate(e=>e.form.reset());
      await page.locator('#defaultKey:enabled').waitFor();
      assert.equal(await key.getAttribute('type'),'password');
      assert.equal(await key.inputValue(),'offline-test-only');
      await page.locator('.key .password input:enabled').waitFor();
      assert.equal(await peerField.inputValue(),'changed-fixture');
      assert.equal(await peerField.getAttribute('type'),'password');
      await page.locator('input[placeholder="群号或 UID"]').fill('different');
      assert.equal(await peerField.inputValue(),'');
      assert.ok(!await peerField.evaluate(e=>e.checkValidity()));
      await page.locator('input[placeholder="群号或 UID"]').fill('123456');
      await page.locator('.key .password input:enabled').waitFor();
      assert.equal(await peerField.inputValue(),'changed-fixture');
      assert.equal(await page.locator('input[placeholder="备注"]').inputValue(),'"><img src=x>');
      assert.equal(await page.locator('select[name=attachmentMode]').inputValue(),'native');
      assert.equal(await page.locator('select[name=cacheMode]').inputValue(),'week');
      assert.equal(await page.locator('input[name=imageSummary]').inputValue(),'自定义测试');
      await page.locator('input[name=imageSummary]').fill('  ');
      await page.locator('button[type=submit]').click();
      await page.waitForFunction(()=>document.querySelector('#view section').shadowRoot.querySelector('[name=imageSummary]').value==='[图片]');
      assert.equal(await page.evaluate(()=>stats.keySubmitted),false);
      assert.deepEqual(await page.evaluate(()=>stats.peerSubmitted),[]);
      assert.equal(await key.inputValue(),'offline-test-only');
      assert.equal(await page.getByLabel('默认解密').isChecked(),false);
      assert.equal(await page.locator('#view img').count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await page.evaluate(()=>{
        location.hash='#/main/message';
        document.querySelector('#view').remove();
        document.querySelector('#app').innerHTML='<div class="aio"><div class="ml-item" id="id"><div class="message"><div class="msg-content-container"><div class="message-content"><span class="text-element text-element--other"><span class="text-normal" id="text"></span></span><span class="lt-slot"></span><span class="pic-element"><img class="image-content" data-path="example.gif"></span><div class="file-element">1234.ec</div></div></div></div></div><div class="chat-input-area"><div class="chat-func-bar"><div class="chat-func-bar__left"><div class="func-bar-native func-bar-shortcuts"><div class="bar-icon"></div></div></div></div><div class="send-btn-wrap"><button class="send-msg">发送</button></div></div></div>';
        document.querySelector('.message').__VUE__=[{props:{msgRecord:{peerUid:'123456'}}}];
        document.querySelector('.aio').__VUE__=[{props:{peerUid:'123456'}}];
        document.querySelector('#text').textContent='\ufe01'.repeat(65)+'猫';
      });
      await page.locator('#qec-toggle').waitFor();
      assert.equal(await page.locator('[data-qec-result]').count(),0);
      assert.deepEqual(await page.evaluate(()=>[stats.messages,stats.images]),[0,0]);
      await page.getByRole('button',{name:/加密发送已关闭/}).click();
      await page.locator('#text + [data-qec-result]').waitFor();
      assert.ok(await page.locator('#text').isHidden());
      assert.ok((await page.locator('#text').textContent()).endsWith('猫'));
      assert.equal(await page.locator('#text + [data-qec-result] img').count(),0);
      assert.equal(await page.locator('#text + [data-qec-result] a').count(),1);
      assert.equal(await page.locator('.lt-slot').count(),1);
      const box=page.locator('.msg-content-container').first();
      assert.match(await box.evaluate(e=>getComputedStyle(e).boxShadow),/54, 137, 237/);
      await page.locator('.qec-photo').waitFor();
      const firstUrl=await page.locator('.qec-photo').getAttribute('src');
      await page.evaluate(()=>{update({isUseTag:false,defaultDecrypt:true});});
      assert.equal(await page.locator('.qec-original').count(),0);
      await page.evaluate(()=>{update({isUseTag:true,activeEC:false});});
      assert.equal(await page.locator('.qec-original').count(),1);
      assert.equal(await page.locator('.qec-photo').getAttribute('src'),firstUrl);
      await page.evaluate(()=>{
        const dest=document.querySelector('.ml-item');
        const message=document.createElement('div');
        message.className='message';
        message.id='receive';
        message.innerHTML='<div class="msg-content-container container--others"><div class="message-content"><span class="text-element"><span class="text-normal"></span></span><div class="pic-element pic-element--gif"><div>加载失败</div></div></div></div>';
        message.__VUE__=[{props:{msgRecord:{peerUid:'123456',elements:[{picElement:{sourcePath:'from-record.gif'}}]}}}];
        message.querySelector('.text-normal').textContent='\ufe03'.repeat(64)+'in';
        dest.append(message);
        window.setTheme('#c42d77');
      });
      await page.locator('#receive .qec-text').waitFor();
      await page.locator('#receive .qec-photo').waitFor();
      assert.equal(await page.locator('#receive .pic-element').isHidden(),true);
      assert.ok((await page.locator('.msg-content-container').evaluateAll(nodes=>nodes.map(e=>getComputedStyle(e).boxShadow))).every(v=>v.includes('196, 45, 119')));
      assert.deepEqual(await page.evaluate(()=>[stats.messages,stats.images]),[2,2]);
      await page.locator('#receive').evaluate(e=>e.remove());
      await page.locator('#qec-toggle').click();
      await page.locator('#qec-toggle[aria-pressed=true]').waitFor();
      await page.keyboard.press('Control+e');
      await page.locator('#qec-toggle[aria-pressed=false]').waitFor();
      await page.locator('.qec-open').click();
      assert.equal(await page.evaluate(()=>stats.opened),'123456');
      await page.locator('.qec-photo').waitFor();
      await page.locator('.qec-photo').click();
      await page.locator('dialog.qec-preview').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('dialog.qec-preview').waitFor({state:'detached'});
      await page.evaluate(()=>{document.querySelector('#text').textContent='\ufe02'.repeat(65)+'file';});
      await page.getByText('下载并解密',{exact:true}).click();
      assert.deepEqual(await page.evaluate(()=>stats.saved),[true,'123456']);
      await page.evaluate(()=>{const t=document.querySelector('#text');t.textContent='\ufe03'.repeat(65)+'wait';setTimeout(()=>{t.textContent='new ordinary message';},30);});
      await page.waitForTimeout(160);
      assert.ok(await page.locator('#text').isVisible());
      assert.equal(await page.locator('#text + [data-qec-result]').count(),0);
      assert.match(await box.evaluate(e=>getComputedStyle(e).boxShadow),/196, 45, 119/);
      await page.locator('.pic-element img').evaluate(image=>image.dataset.path='ordinary.png');
      await page.locator('.qec-photo').waitFor({state:'detached'});
      assert.equal(await box.evaluate(e=>getComputedStyle(e).boxShadow),'none');
      assert.equal(await page.locator('#text').textContent(),'new ordinary message');
      assert.equal(await page.locator('#qec-toggle').count(),1);
      await picturesOnly(page);
      if (theme==='light' && width===760) await switching(page);
      await inViewer(page);
      assert.deepEqual(errors,[]);
      cases++;
      await page.close();
    }
  }finally {await browser.close();}
  console.log('Offline settings/chat scenarios passed:',cases);
})().catch(e=>{console.error(e.stack);process.exitCode=1});
