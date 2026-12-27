'use strict';
// QwQNT's CommonJS renderer wrapper supplies __self. This file intentionally has no Node imports.
(() => {
  const meta=__self.meta.packageJson;
  const chatRoute=()=>/^#\/(?:main|chat|record|forward|image-viewer|imageViewer)(?:\/|\?|$)/.test(location.hash);
  const viewerRoute=()=>/^#\/(?:image-viewer|imageViewer)(?:\/|\?|$)/.test(location.hash);
  const settingsRoute=()=>/^#\/setting(?:\/|\?|$)/.test(location.hash);
  const el=(tag, cls, text)=>{
    const node=document.createElement(tag);
    if (cls) node.className=cls;
    if (text!==undefined) node.textContent=text;
    return node;
  };
  const button=(text, onClick)=>{
    const b=el('button','',text);
    b.type='button';
    b.addEventListener('click', onClick);
    return b;
  };
  let toastTimer;
  function toast(message) {
    let t=document.getElementById('qec-toast');
    if (!t) {
      t=el('div');
      t.id='qec-toast';
      t.setAttribute('role','status');
      t.style.cssText='position:fixed;bottom:60px;left:50%;transform:translateX(-50%);padding:9px 14px;border-radius:9px;background:#232731;color:white;font-size:13px;max-width:80vw;box-shadow:0 4px 24px #0003;z-index:2147483300;pointer-events:none';
      document.body.append(t);
    }
    t.textContent=message;
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>t.remove(),3500);
  }
  const copy=async text=>{
    try {await navigator.clipboard.writeText(text); toast('已复制');}
    catch {toast('复制失败，请手动选择内容');}
  };
  const err=e=>toast(String(e?.message || '操作失败').replace(/^Error: /,''));
  const openFile=async (peer='',name='')=>{
    try {if (await window.qwqntEncryptChat.openFile(peer,name)) toast('已另存解密后的文件');}
    catch (e) {err(e);}
  };

  async function settings(view,api) {
    if (!view || view.dataset.qecSettings) return;
    view.dataset.qecSettings='1';
    const host=el('section');
    view.append(host);
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=`
      <style>
        :host{display:block;color:var(--text_primary,#323b50);font:14px/1.55 system-ui,sans-serif;color-scheme:light}
        @media(prefers-color-scheme:dark){:host{color-scheme:dark;color:var(--text_primary,#e5e7eb)}}
        *{box-sizing:border-box} h2,h3,p{margin:0}h2{font-size:19px}h3{font-size:14px}
        form{margin:12px auto 24px;width:min(100%,780px);display:grid;gap:12px}
        article{border-radius:12px;padding:16px;background:var(--bg_middle_light,#8881);display:grid;gap:12px;min-width:0}
        label,header,footer,.row{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}
        input,select,button{font:inherit;color:inherit;border-radius:7px;padding:7px 10px;background:var(--fill_standard_secondary,#8882);min-width:0;border:1px solid #80808036}
        select{max-width:100%}option{background:var(--bg_middle_light,Canvas)}
        button{cursor:pointer;font-weight:500;border-color:transparent}button:hover{filter:brightness(1.08)}
        button[disabled]{cursor:default;opacity:.55}button.primary{background:var(--brand_standard,#2766d9);color:white}
        input[type=checkbox]{width:17px;height:17px;accent-color:var(--brand_standard,#2766d9)}
        input[type=color]{width:54px;height:32px;padding:2px}
        .password{position:relative;flex:1;min-width:146px}
        .password input{width:100%;padding-right:42px}
        .password input::-ms-reveal{display:none}
        .password button{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:30px;height:30px;
          display:grid;place-items:center;border:0;padding:0;background:transparent;color:var(--icon_primary,currentColor)}
        .password button:hover{background:var(--overlay_hover,#8882)}
        .password button:focus-visible{outline:2px solid var(--brand_standard,#2766d9)}
        .password button[aria-pressed=false] .slash{display:none}
        input[name=imageSummary]{width:15em;max-width:100%}
        small,p{font-size:12px;color:var(--text_secondary,#808080)}
        .key{display:grid;grid-template-columns:1fr 1.3fr 1.6fr auto;gap:6px;margin-top:8px}
        .key input,.key .password{min-width:0;width:100%}#uid{user-select:text;overflow-wrap:anywhere}
        .actions{display:flex;gap:8px;flex-wrap:wrap}
        #error{color:var(--text_error,#c74b43)}
        @media(max-width:620px){.key{grid-template-columns:1fr 1fr}section{max-width:100%}}
      </style>
      <form>
        <header><h2>加密聊天</h2><small id="version"></small></header>
        <article>
          <div class="row"><h3>共享密钥</h3><small id="storage"></small></div>
          <div class="row">
            <label for="defaultKey">默认密钥</label>
            <div class="password">
              <input id="defaultKey" name="encryptionKey" autocomplete="new-password" spellcheck="false" autocapitalize="off"
                maxlength="2048" type="password" aria-describedby="defaultHint" required disabled>
              <button id="toggleKey" type="button" aria-label="显示默认密钥" aria-controls="defaultKey" aria-pressed="false" disabled>
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
                  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/>
                  <circle cx="12" cy="12" r="3.1"/><path class="slash" d="M3 3l18 18"/>
                </svg>
              </button>
            </div>
          </div>
          <p id="defaultHint">内置密钥随插件公开。私密聊天请改用双方约定的随机长密钥。</p>
          <div class="row"><h3>独立密钥</h3><button id="add" type="button">添加会话</button></div>
          <p>群聊填写群号，私聊填写对方 UID。独立密钥优先。点击眼睛可查看当前行的密钥，变更群号或 UID 后请重新填写。</p>
          <div id="rows"></div>
          <div class="row"><small id="uid"></small><button id="copy" type="button">复制我的 UID</button></div>
        </article>
        <article>
          <h3>收发与显示</h3>
          <label>启用加密发送（Ctrl + E）<input name="activeEC" type="checkbox"></label>
          <p>作用于所有聊天窗口及其他插件的发言。口令红包等依赖原文的功能请勿与它同时开启。@、表情、引用和会话信息保持原样。</p>
          <label>默认解密<input name="defaultDecrypt" type="checkbox" aria-describedby="decryptHint"></label>
          <p id="decryptHint">开启加密发送时始终自动解密。关闭加密发送后，只有勾选此项才会自动解密。</p>
          <label>文字外显风格<select name="currentStyleName">
            <option value="Neko">猫语</option><option value="Doggo">小狗语</option><option value="Birdie">小鸟语</option>
            <option value="Bangboo">邦布语</option><option value="Hilichurl">丘丘语</option><option value="Nier">尼尔语</option>
          </select></label>
          <label>图片外显文本<input type="text" name="imageSummary" maxlength="80" placeholder="[图片]" aria-describedby="summaryHint"></label>
          <p id="summaryHint">作为新发加密图片的公开摘要，留空恢复为「[图片]」。请勿填写私密内容。</p>
          <label>主题色<input type="color" name="mainColor"></label>
          <p>成功解密的文字和图片气泡会用主题色高亮，收发双方的消息均生效。</p>
          <label>显示原外显文字<input name="isUseTag" type="checkbox"></label>
          <label>突出显示加密输入区域<input name="isUseEnhanceArea" type="checkbox"></label>
        </article>
        <article>
          <div class="row"><h3>解密缓存</h3><button id="clearCache" type="button">清空缓存</button></div>
          <label>图片明文缓存<select name="cacheMode" aria-describedby="cacheHint">
            <option value="session">退出 QQ 时清理</option>
            <option value="week">最多保留 7 天</option>
            <option value="off">关闭写盘</option>
          </select></label>
          <p id="cacheHint">能读取缓存目录的人也能查看图片。磁盘上限 256 MiB，关闭写盘并保存会清空图片缓存。聊天文字只在内存中临时复用。</p>
          <p style="overflow-wrap:anywhere">图片保存在 qwqnt-storage/data/qwqnt-encrypt-chat/decryptedImgs。</p>
        </article>
        <article>
          <h3>加密附件与旧版配置</h3>
          <label>文件传输<select name="attachmentMode" aria-describedby="cloudStatus">
            <option value="qlogo">QLogo-Img 图床</option><option value="native">QQ 原生附件</option>
          </select></label>
          <p id="cloudStatus" role="status"></p>
          <p>图片消息始终使用 QQ 原图通道发送加密图片。此选项仅控制作为文件发送的附件。</p>
          <p>文件上限 20 MiB。图床模式上传加密 PNG，回读校验后发送加密卡片，图床会保留密文链接。QQ 原生模式发送 .ec 附件，收到后先用 QQ 下载，再在对应会话右键点击加密按钮解密。此处可用默认密钥打开 .ec 或旧版 PNG 文件。</p>
          <div class="actions"><button type="button" id="open">解密本地文件</button><button type="button" id="import">导入旧版 config.json</button></div>
        </article>
        <footer><p id="error" role="alert"></p><div class="actions"><button type="button" id="reload">重新载入</button><button type="submit" class="primary">保存设置</button></div></footer>
      </form>`;
    const $=id=>root.getElementById(id);
    const form=root.querySelector('form');
    const values=form.elements;
    let cfg;
    const keyBox=$('defaultKey').parentElement;
    // Clone the empty markup once, before any saved value can enter the default field.
    const passwordTemplate=keyBox.cloneNode(true);
    const peers=new Map();
    let nextId=0, keyRequest=0, loadingKeys=false;
    function password(box,name) {
      const input=box.querySelector('input'),eye=box.querySelector('button');
      const field={input,eye,edited:false};
      field.show=visible=>{
        input.type=visible?'text':'password';
        eye.title=(visible?'隐藏':'显示')+name;
        eye.setAttribute('aria-label',eye.title);
        eye.setAttribute('aria-pressed',String(visible));
      };
      field.reset=(saved)=>{
        field.show(false);
        field.edited=false;
        input.value='';
        input.setCustomValidity('');
        input.disabled=eye.disabled=saved;
      };
      field.fill=value=>{
        if (!input.disabled || field.edited || typeof value!=='string') return;
        input.value=value;
        input.disabled=eye.disabled=false;
      };
      input.oninput=()=>{
        field.edited=true;
        input.setCustomValidity(input.value.trim() || !input.required?'':name+'不能为空');
      };
      eye.onclick=()=>field.show(input.type==='password');
      return field;
    }
    const globalKey=password(keyBox,'默认密钥');
    function maskAll() {
      globalKey.show(false);
      for (const {field} of peers.values()) field.show(false);
    }
    function concealKeys() {
      maskAll();
      keyRequest++;
      loadingKeys=false;
      if (!globalKey.edited) globalKey.reset(true);
      for (const {field,id,savedId} of peers.values()) {
        if (!field.edited && savedId && id.value.trim()===savedId) field.reset(true);
      }
    }
    // Hako registers hidden panels. Fetch only the keys for the visible panel, and
    // check the original row identities again after the asynchronous read.
    const panelOpen=()=>settingsRoute() && !document.hidden && host.getClientRects().length>0;
    async function syncKeys() {
      if (!panelOpen()) {concealKeys();return;}
      if (!cfg || cfg.locked || loadingKeys) return;
      const rows=[...peers.values()].filter(r=>r.savedId && r.field.input.disabled && r.id.value.trim()===r.savedId);
      if (!globalKey.input.disabled && !rows.length) return;
      const request=++keyRequest;
      loadingKeys=true;
      try {
        const [key,keys]=await Promise.all([
          globalKey.input.disabled?api.defaultKey(cfg.rev):null,
          rows.length?api.independentKeys(cfg.rev,rows.map(r=>r.savedId)):[]
        ]);
        if (request!==keyRequest || !panelOpen()) return;
        globalKey.fill(key);
        rows.forEach(({id,field,savedId},i)=>{
          if (id.isConnected && id.value.trim()===savedId) field.fill(keys[i]);
        });
      } catch (e) {if (request===keyRequest) showError(e);}
      finally {if (request===keyRequest) loadingKeys=false;}
    }
    new ResizeObserver(syncKeys).observe(host);
    document.addEventListener('visibilitychange',syncKeys);
    window.addEventListener('hashchange',()=>{maskAll();syncKeys();});
    window.addEventListener('blur',maskAll);
    window.addEventListener('pagehide',concealKeys);
    window.addEventListener('pageshow',syncKeys);
    const switches=['activeEC','defaultDecrypt','isUseTag','isUseEnhanceArea'];
    function row(item={}) {
      const group=el('div','key');
      const savedId=item.id || '';
      group.setAttribute('role','group');
      group.setAttribute('aria-label','独立密钥 '+(nextId+1));
      function textInput(label,value,max) {
        const input=el('input');
        input.type='text';input.autocomplete='off';input.maxLength=max;
        input.placeholder=label;input.setAttribute('aria-label',label);
        input.value=value || '';
        group.append(input);
        return input;
      }
      const note=textInput('备注',item.note,120), id=textInput('群号或 UID',savedId,128);
      const box=passwordTemplate.cloneNode(true),field=password(box,'独立密钥');
      field.input.id='peerKey-'+(++nextId);
      field.input.removeAttribute('name');
      field.input.removeAttribute('aria-describedby');
      field.input.placeholder='独立密钥';
      field.input.setAttribute('aria-label','独立密钥');
      field.eye.removeAttribute('id');
      field.eye.setAttribute('aria-controls',field.input.id);
      field.input.required=!!savedId;
      field.reset(!!savedId);
      // Never move a saved secret to a different peer by editing just the UID.
      let original=!!savedId;
      id.oninput=()=>{
        const same=!!savedId && id.value.trim()===savedId;
        if (same===original) return;
        original=same;
        field.reset(same);
        if (same) syncKeys();
      };
      peers.set(group,{note,id,field,savedId});
      group.append(box,button('移除',()=>{
        field.reset(false);
        peers.delete(group);
        group.remove();
      }));
      $('rows').append(group);
    }
    function describeTransport() {
      $('cloudStatus').textContent = !cfg?.hasQLogo
        ? '未加载 QLogo-Img，已自动使用 QQ 原生附件。'
        : values.attachmentMode.value === 'native'
          ? '已选择 QQ 原生附件。保存后将保留此选择，文件不会上传图床。'
          : '已检测到 QLogo-Img，默认使用图床。上传或校验失败时会中止发送。';
    }
    values.attachmentMode.addEventListener('change',describeTransport);
    function render(c) {
      if (!c) return;
      cfg=c;
      $('version').textContent='QwQNT · '+meta.version;
      $('storage').textContent=c.locked?'配置不可用':!c.available?'系统密钥库不可用':c.usingBuiltinKey?'正在使用内置密钥':'已保存默认密钥';
      $('defaultHint').textContent=c.usingBuiltinKey?'内置密钥随插件公开。私密聊天请改用双方约定的随机长密钥。':'请与对方使用相同的密钥。点击右侧眼睛可查看或隐藏默认密钥。';
      $('error').textContent=c.locked?'配置读取失败，已暂停发送。请恢复有效配置后重启。':c.cacheWarning || '';
      $('uid').textContent=c.ownUID?'我的 UID · '+c.ownUID:'尚未获得当前 UID';
      $('copy').disabled=!c.ownUID;
      for(const k of switches) values[k].checked=c[k];
      values.imageSummary.value=c.imageSummary;
      values.cacheMode.value=c.cacheMode;
      values.mainColor.value=c.mainColor;
      values.attachmentMode.value=c.hasQLogo ? c.attachmentMode : 'native';
      values.attachmentMode.querySelector('[value="qlogo"]').disabled=!c.hasQLogo;
      values.attachmentMode.disabled=!c.hasQLogo;
      describeTransport();
      values.currentStyleName.value=c.currentStyleName;
      concealKeys();
      globalKey.reset(true);
      peers.clear();
      $('rows').replaceChildren();
      for (const entry of c.independentKeyList) row(entry);
      syncKeys();
    }
    function showError(e){$('error').textContent=e.message || '请检查设置';}
    $('copy').onclick=()=>cfg?.ownUID&&copy(cfg.ownUID);
    $('add').onclick=()=>row();
    $('open').onclick=()=>openFile();
    $('clearCache').onclick=async()=>{
      $('clearCache').disabled=true;
      try {
        await api.clearCache();
        if (!cfg?.locked) $('error').textContent='';
        toast('已清空缓存，当前显示的消息不受影响');
      }
      catch(e){showError(e);}
      finally{$('clearCache').disabled=false;}
    };
    function reload() {
      maskAll();
      return api.settings().then(render).catch(showError);
    }
    $('reload').onclick=reload;
    form.onreset=event=>{event.preventDefault();reload();};
    $('import').onclick=()=>{
      maskAll();
      return api.importSettings().then(c=>{if (c) {render(c);toast('旧版配置已导入');}}).catch(showError);
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!cfg) return;
      const patch={
        ...(globalKey.edited?{encryptionKey:globalKey.input.value}:{}),
        imageSummary:values.imageSummary.value,
        cacheMode:values.cacheMode.value,
        attachmentMode:values.attachmentMode.value,
        mainColor:values.mainColor.value,currentStyleName:values.currentStyleName.value,
        independentKeyList:[...peers.values()].map(({note,id,field})=>({
          note:note.value,id:id.value,...(field.edited?{key:field.input.value}:{})
        }))
      };
      maskAll();
      for(const k of switches) patch[k]=values[k].checked;
      const submit=form.querySelector('[type=submit]');
      submit.disabled=true;
      try {render(await api.save(patch,cfg.rev));toast('设置已保存');}
      catch(e){showError(e);}
      finally{submit.disabled=false;}
    };
    await reload();
  }
  const chatCSS=`
    #qec-toggle {display:inline-flex;align-items:center;justify-content:center;flex:none;gap:3px;height:30px;
      padding:0 6px;border-radius:7px;background:transparent;color:var(--icon_primary,currentColor);
      font:12px/1.1 system-ui;cursor:pointer;border:1px solid transparent;app-region:no-drag}
    #qec-toggle:hover{background:var(--overlay_hover,#8882)}
    #qec-toggle[aria-pressed=true]{color:var(--qec-color);background:color-mix(in srgb,var(--qec-color) 12%,transparent)}
    #qec-toggle svg{display:block;width:19px;height:19px}
    #qec-toggle.qec-floating{position:absolute;right:11px;top:3px;z-index:20;background:var(--bg_middle_light,#443)}
    .chat-input-area.qec-enhanced{box-shadow:inset 0 0 0 1.5px var(--qec-color)!important}
    .chat-input-area.qec-active .send-msg::before{content:"加密 · ";font-size:12px}
    [data-qec-hidden]{display:none!important}
    /* A picture and its caption share one outer edge, even outside a QQ bubble. */
    :is(#app .msg-content-container,.msg-content-container):has(.qec-text[data-qec-result]){
      box-shadow:inset 0 0 0 1.5px var(--qec-color),0 0 8px 2px color-mix(in srgb,var(--qec-color) 58%,transparent)!important;
    }
    :is(#app .msg-content-container,.msg-content-container):has(.qec-photo-wrap[data-qec-result]),
    .qec-photo-wrap[data-qec-result]:not(.msg-content-container *){
      box-shadow:0 0 0 1.5px var(--qec-color),0 0 8px 2px color-mix(in srgb,var(--qec-color) 58%,transparent)!important;
    }
    :is(.qec-text,.qec-photo-wrap) .qec-meta:not([data-failed])::before{content:"";display:inline-block;flex:none;width:7px;height:7px;
      border-radius:50%;background:var(--qec-color);box-shadow:0 0 4px var(--qec-color)}
    .qec-photo-wrap{display:inline-flex;flex-direction:column;vertical-align:middle;max-width:100%;border-radius:6px}
    .qec-photo-wrap .qec-meta{white-space:nowrap;margin:0;padding:4px 9px 5px}
    .qec-photo-wrap .qec-meta[data-failed]{color:var(--text_error,#e85346)}
    .qec-readable{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;user-select:text;cursor:text}
    .qec-readable a{color:inherit;text-decoration:underline}
    .qec-meta{display:flex;align-items:center;gap:7px;flex-wrap:wrap;line-height:1.5;opacity:.82;
      margin-top:4px;font-size:11px;white-space:normal;user-select:none}
    .qec-readable button,.qec-open{font:12px/1.45 system-ui;cursor:pointer;color:inherit;
      background:color-mix(in srgb,currentColor 9%,transparent);border-radius:6px;border:0;padding:3px 7px;user-select:none}
    .qec-readable button:hover,.qec-open:hover{background:color-mix(in srgb,currentColor 20%,transparent)}
    .qec-meta button{font-size:11px;padding:0 4px}.qec-meta .qec-original{opacity:.84}
    .qec-file{display:grid;gap:6px;padding:4px 0;white-space:normal;cursor:default}
    .qec-file .qec-name{font-weight:600}.qec-file button{justify-self:start}
    .qec-file small{font-size:11px;opacity:.82}
    .msg-content-container:has(> .message-content > .qec-photo-wrap),
    .message-content:has(> .qec-photo-wrap),.qec-has-image{
      width:auto!important;height:auto!important;max-width:100%!important;max-height:none!important}
    .qec-photo-wrap .qec-photo{display:block;max-width:min(320px,54vw);max-height:360px;object-fit:contain;
      border:0;outline:none;box-shadow:none;border-radius:6px 6px 0 0;cursor:zoom-in}
    .qec-photo:focus-visible + .qec-meta{text-decoration:underline;text-underline-offset:2px}
    dialog.qec-preview{position:fixed;background:transparent;padding:0;border:0;max-width:96vw;max-height:96vh;
      margin:auto;z-index:2147483200;border-radius:8px;cursor:zoom-out}
    dialog.qec-preview::backdrop{background:#111b}dialog.qec-preview img{display:block;max-width:95vw;max-height:95vh;object-fit:contain}
  `;
  function peerFrom(element) {
    const msg=element?.closest?.('.message') ?? element?.closest?.('.ml-item')?.querySelector('.message');
    for(const vm of msg?.__VUE__ || []) {
      const id=vm?.props?.msgRecord?.peerUid ?? vm?.props?.peerUid;
      if (id) return String(id);
    }
    const area=element?.closest?.('.aio') || document.querySelector('.aio');
    for(const vm of area?.__VUE__ || []) {
      const id=vm?.props?.peerUid ?? vm?.props?.peer?.peerUid;
      if (id) return String(id);
    }
    return '';
  }
  function appendText(result,text) {
    // Construct text nodes, never interpret authenticated text as markup.
    for (const s of text.split(/(https?:\/\/[^\s<>"']+)/ig)) {
      if (/^https?:\/\//i.test(s)) {
        try {
          const url=new URL(s);
          if (!['https:','http:'].includes(url.protocol) || url.username || url.password) throw new Error();
          const a=el('a','',s);a.href=url.href;
          a.target='_blank';a.rel='noreferrer noopener';
          result.append(a);
          continue;
        } catch { /* Render malformed URLs as ordinary text. */ }
      }
      result.append(document.createTextNode(s));
    }
  }
  function fileCard(info,raw,peer,api) {
    const result=el('span','qec-readable qec-file');
    result.append(el('span','qec-name',info.name));
    if (info.cloud) {
      result.append(el('small','', '加密附件 · QLogo-Img · '+(info.size/1024).toFixed(1)+' KiB'));
      const save=button('下载并解密',async e=>{
        e.preventDefault();e.stopPropagation();
        save.disabled=true; save.textContent='正在处理…';
        try {if (await api.saveCloud(raw,peer)) toast('附件已解密并保存');}
        catch(error){err(error);}
        finally{save.disabled=false;save.textContent='下载并解密';}
      });
      result.append(save);
    } else {
      result.append(el('small','','旧版附件 · 仅打开手动下载的 PNG 文件'));
      if (info.url) result.append(button('复制文件链接',()=>copy(info.url)));
      result.append(button('解密本地文件',()=>openFile(peer,info.name)));
    }
    return result;
  }
  function showOriginal(result,raw,enabled) {
    const tag=result.querySelector('.qec-meta');
    tag.querySelector('.qec-original')?.remove();
    if (!enabled) return;
    const original=raw.replace(/[\ufe00-\ufe0f]/g,'');
    if (original) tag.lastElementChild.before(el('span','qec-original',original));
  }
  function textView(value,raw,peer,api,state) {
    if (value.file) return fileCard(value.file,raw,peer,api);
    const result=el('span','qec-readable qec-text');
    const content=el('span');
    appendText(content,value.text);result.append(content);
    const tag=el('span','qec-meta');
    tag.append(el('span','','已解密'));
    tag.append(button('复制',event=>{
      event.preventDefault();event.stopPropagation();copy(value.text);
    }));
    result.append(tag);
    showOriginal(result,raw,state.isUseTag);
    return result;
  }

  function imageView(value,token,loadBytes,openNative) {
    const result=el('span','qec-readable qec-photo-wrap');
    const image=el('img','qec-photo');
    let retrying=false,opening=false;
    // The storage URL may have been evicted or may not be supported by this QQ build.
    async function retry() {
      if (!value.cacheUrl || token.blob) {image.alt='无法显示图片，请查看原图后重试';return;}
      if (retrying || !result.isConnected) return;
      retrying=true;
      const bytes=await loadBytes().catch(()=>null);
      if (!result.isConnected) return;
      if (!bytes?.blob) {image.alt='无法显示图片，请查看原图后重试';return;}
      token.blob=URL.createObjectURL(bytes.blob);
      image.src=token.blob;
      if (token.preview) token.preview.querySelector('img').src=token.blob;
    }
    image.addEventListener('error',retry);
    if (!value.cacheUrl) token.blob=URL.createObjectURL(value.blob);
    image.src=value.cacheUrl || token.blob;
    image.decoding='async';
    image.alt='已解密图片';
    image.title='查看图片';
    image.setAttribute('role','button');
    image.tabIndex=0;
    async function show(e) {
      e.preventDefault();e.stopPropagation();
      if (opening || e.repeat || e.detail>1 || token.preview) return;
      opening=true;
      try {
        if (!image.naturalWidth) await image.decode().catch(()=>{});
        if (!result.isConnected || await openNative()) return;
      } catch { /* Older QQ builds and unavailable cache files can use the in-memory view. */ }
      finally {opening=false;}
      if (!result.isConnected) return;
      const d=el('dialog','qec-preview');
      token.preview=d;
      const img=el('img');img.addEventListener('error',retry);img.src=image.src;img.alt='点击关闭预览';
      d.append(img);
      d.addEventListener('click',()=>d.close());
      d.addEventListener('close',()=>{token.preview=null;d.remove();},{once:true});
      document.body.append(d);
      d.showModal();
    }
    image.onclick=show;
    image.ondblclick=e=>{e.preventDefault();e.stopPropagation();};
    image.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')show(e);};
    const caption=el('span','qec-meta',value.localOnly?'本地预览 · 未发送':'已解密图片');
    if (value.localOnly) caption.dataset.failed='';
    result.append(image,caption);
    return result;
  }

  // Retain the authenticated payload, never a message node, object URL or IPC byte array.
  // Text and images have separate LRU budgets so a large photo cannot evict a chat's text.
  function resultCache(load, maxEntries, maxBytes, resume) {
    const entries=new Map(), pending=new Map();
    let used=0;
    function get(raw,peer) {
      const key=peer.length+':'+peer+raw;
      const hit=entries.get(key);
      if (hit) {
        entries.delete(key);
        entries.set(key,hit);
        return hit.value;
      }
      if (pending.has(key)) return pending.get(key);
      const task=load(raw,peer).then(value=>{
        // A reset also invalidates requests made before a key, account or mode change.
        if (pending.get(key)!==task || !peer || !value || value.localOnly || value.cacheUrl || value.cacheable===false) return value;
        const size=key.length*2+(value.blob?.size ?? (value.text ?? JSON.stringify(value.file)).length*2);
        if (size>maxBytes) return value;
        while (entries.size>=maxEntries || used+size>maxBytes) {
          const oldest=entries.keys().next().value;
          used-=entries.get(oldest).size;
          entries.delete(oldest);
        }
        entries.set(key,{size,value});
        used+=size;
        return value;
      }).finally(()=>{
        if (pending.get(key)!==task) return;
        pending.delete(key);
        resume();
      });
      pending.set(key,task);
      return task;
    }
    return {
      get, get busy(){return pending.size;},
      clear(){entries.clear();pending.clear();used=0;}
    };
  }

  function chat(api) {
    const css=el('style','',chatCSS);
    document.head.append(css);
    let cfg, pending=false, scheduled=false, disposed=false;
    const completed=new Map();
    let observed=new WeakMap();
    const candidates=new Set(), photos=new Set();
    const textCache=resultCache((raw,peer)=>api.text(raw,peer),256,1024*1024,()=>{
      if (candidates.size) request();
    });
    async function loadImage(raw,peer,bytesOnly=false) {
      const value=await api.image(raw,peer,bytesOnly);
      if (value?.cacheUrl?.startsWith('storage://')) return value;
      return value?.bytes && {blob:new Blob([value.bytes],{type:value.mime}),localOnly:value.localOnly,cacheable:value.cacheable};
    }
    const imageCache=resultCache(loadImage,16,4*1024*1024,()=>{
      if (photos.size) request();
    });
    const txt='.text-element .text-normal,.message-content .text-normal,.mixed-container .text-normal,.mixed-container > span:not(.text-element),.reply-element .text-normal';
    const picture='.pic-element,.image-content img,img.image-content,.main-area__image img,img.main-area__image';
    const file='.file-element,.file-message,.file-content,.normal-file';
    const selector=[txt,picture,file].join(',');
    function restore(node, token) {
      if (token.native) {
        const {state,previous,url,source}=token.native;
        if (node.getAttribute('src')===url) {
          if (state?.appImgSrc===url) Object.assign(state,previous);
          node.setAttribute('src',source);
        }
      } else token.result?.remove();
      token.preview?.remove();
      if(token.blob) URL.revokeObjectURL(token.blob);

      node.removeAttribute('data-qec-hidden');
      if(token.picture && !token.parent?.querySelector('.qec-photo-wrap')) token.parent?.classList.remove('qec-has-image');
      completed.delete(node);
      observed.delete(node);
    }
    function clearCaches() {
      textCache.clear();
      imageCache.clear();
      if (candidates.size || photos.size) request();
    }
    function clearResults() {
      clearCaches();
      candidates.clear();
      photos.clear();
      for (const [node,t] of completed) restore(node,t);
      observed=new WeakMap();
    }
    function forget() {
      clearResults();
      document.getElementById('qec-toggle')?.remove();
      for(const area of document.querySelectorAll('.chat-input-area.qec-active,.chat-input-area.qec-enhanced')) area.classList.remove('qec-active','qec-enhanced');
    }
    function input() {
      if (!chatRoute() || !cfg) return;
      const area=document.querySelector('.chat-input-area');
      if (!area) return;
      const bars=area.querySelectorAll('.chat-func-bar .func-bar-native,.chat-func-bar .func-bar');
      const bar=area.querySelector('.chat-func-bar__right .func-bar-native') || bars[bars.length-1] || area.querySelector('.chat-func-bar') || area;
      let b=area.querySelector('#qec-toggle');
      if (!b) {
        b=button('',toggle);
        b.id='qec-toggle';
        b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="10" width="15" height="11" rx="2.4"/><path class="qec-shackle" d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v3"/></svg>';
        b.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();openFile(peerFrom(b));};
      }
      if (b.parentElement!==bar) bar.prepend(b);
      const state=cfg.locked?'密钥配置异常':cfg.activeEC?'加密发送已启用':'加密发送已关闭';
      b.title=state+' · Ctrl + E 切换 · 右键解密附件';
      b.setAttribute('aria-label',b.title);
      b.setAttribute('aria-pressed',String(cfg.activeEC));
      b.classList.toggle('qec-floating',bar===area);
      b.querySelector('.qec-shackle').setAttribute('d',cfg.activeEC?'M8 10V7a4 4 0 0 1 8 0v3':'M8 10V7a4 4 0 0 1 8 0');
      // --qec-color is set on the document so bubbles outside the editor inherit it as well.
      area.classList.toggle('qec-active',cfg.activeEC);
      area.classList.toggle('qec-enhanced',cfg.activeEC && cfg.isUseEnhanceArea);
    }
    async function toggle() {
      if (pending) return;
      pending=true;
      try {
        const state=await api.toggle();
        setState(state);toast(state.activeEC?'已开启加密发送 · 所有会话':'已关闭加密发送');
      } catch (e) {err(e);}
      finally {pending=false;}
    }
    function rawImage(node,includeOrdinary=false) {
      const img=node.tagName==='IMG'?node:node.querySelector('img:not(.qec-photo)');
      const paths=[img?.getAttribute('data-path'),img?.getAttribute('src')];
      const matches=p=>typeof p==='string' && (/(?:\.|%2e)gif(?:[?#]|$)/i.test(p) ||
        (includeOrdinary && /(?:\.|%2e)(?:png|jpe?g|webp|bmp|avif)(?:[?#]|$)/i.test(p)));
      const msg=node.closest('.message');
      const host=node.closest('.pic-element');
      // QQ may show only a loading placeholder, or a JPEG thumbnail, for a GIF.
      // Match the original from this very message, including multi-image messages.
      if (host && msg && !host.closest('.reply-element')) {
        const record=msg.__VUE__?.map(vm=>vm?.props?.msgRecord).find(r=>Array.isArray(r?.elements));
        const pictures=record?.elements.filter(el=>el?.picElement).map(el=>el.picElement);
        if (pictures?.length) {
          const hosts=[...msg.querySelectorAll('.pic-element')].filter(el=>!el.closest('.reply-element'));
          const byId=pictures.find(p=>p.md5HexStr && paths.some(v=>v?.toLowerCase().includes(String(p.md5HexStr).toLowerCase())));
          const entry=byId || (hosts.length===pictures.length && pictures[hosts.indexOf(host)]);
          if (matches(entry?.sourcePath)) return entry.sourcePath;
        }
      }
      return paths.find(matches) || '';
    }
    async function openGallery(node,t) {
      if (completed.get(node)!==t || !cfg?.autoDecrypt || !node.isConnected ||
          peerFrom(node)!==t.peer || rawImage(node)!==t.raw) return true;
      if (!api.openImages || t.localOnly || viewerRoute()) return false;
      // Keep QQ's gallery in DOM order even when pictures finished decrypting out of order.
      const scope=node.closest('.ml-list,.aio,.message-list') || node.closest('.message');
      const nodes=t.peer && scope ? [...scope.querySelectorAll(picture)].filter(n=>n.tagName!=='IMG'||!n.closest('.pic-element')) : [node];
      const rows=[];
      let index=-1;
      for (const n of nodes) {
        const other=completed.get(n);
        if (n!==node && (n.closest('.reply-element') || peerFrom(n)!==t.peer || other?.localOnly)) continue;
        const src=rawImage(n,!other);
        if (!src || (other && (!other.picture || other.native || other.peer!==t.peer || src!==other.raw))) continue;
        const img=other?other.result.querySelector('.qec-photo'):n.tagName==='IMG'?n:n.querySelector('img');
        if (!img?.naturalWidth || !img.naturalHeight) continue;
        if (n===node) index=rows.length;
        rows.push({src,width:img.naturalWidth,height:img.naturalHeight,ordinary:!other});
      }
      if (index<0) return false;
      const start=Math.max(0,Math.min(index-15,rows.length-32));
      return api.openImages(rows.slice(start,start+32),index-start,t.peer,cfg.keyRev);
    }
    // QQ resolves a local file in its own window. When plaintext files are disabled,
    // decode the carrier there, keeping its original image, zoom, pan and rotate handlers.
    async function displayInViewer(node,t,value) {
      const source=node.getAttribute('src');
      const url=value.cacheUrl || URL.createObjectURL(value.blob);
      const probe=el('img');
      try {
        probe.src=url;
        await probe.decode();
        if (!node.complete) await node.decode().catch(()=>{});
        if (!viewerRoute() || !cfg?.autoDecrypt || !node.isConnected || observed.get(node)!==t ||
            source!==node.getAttribute('src') || rawImage(node)!==t.raw) return;
        const area=node.closest('.main-area');
        const state=area?.__VUE__?.find(vm=>vm?.type?.name==='ImageViewer'||vm?.type?.__name==='ImageViewer')?.setupState;
        const previous={};
        const width=probe.naturalWidth,height=probe.naturalHeight;
        if (state && 'appImgSrc' in state && state.imageOriginSize && state.imageViewSize) {
          const ratio=window.devicePixelRatio || 1;
          const scale=Math.min(1,Math.max(1,innerWidth-32)*ratio/width,Math.max(1,innerHeight-88)*ratio/height);
          const changes={appImgSrc:url,imageOriginSize:{width,height},curScale:scale,initScale:scale,
            imageViewSize:{width:width*scale/ratio,height:height*scale/ratio}};
          for (const name of Object.keys(changes)) previous[name]=state[name];
          Object.assign(state,changes);
        }
        t.native={state,previous,url,source};
        if (!value.cacheUrl) t.blob=url;
        t.result=node;
        completed.set(node,t);
        node.setAttribute('src',url);
      } finally {
        if (!t.native) {
          if (!value.cacheUrl) URL.revokeObjectURL(url);
          if (observed.get(node)===t) observed.delete(node);
        }
      }
    }
    async function scan(node) {
      if (!cfg?.autoDecrypt || !node.isConnected || node.closest('[data-qec-result],.qmd-rendered,[data-qmd-hidden]')) return;
      if (!node.matches('.text-normal') && node.querySelector('.text-normal')) return;
      const picture=node.tagName==='IMG'||node.matches('.pic-element');
      const isFile=!picture && node.matches(file);
      const old=observed.get(node);
      if (old?.native && node.getAttribute('src')===old.native.url) return;
      const raw=picture?rawImage(node):node.textContent;
      if (!raw || raw.length>131072 || (isFile ? !/\.ec(?:\b|$)/i.test(raw) || node.querySelector(file)
          : !picture && !/[\ufe00-\ufe0f]{32,}/u.test(raw))) {
        if (old) restore(node,old);
        return;
      }
      const peer=peerFrom(node);
      if (old && !old.native && old.raw===raw && old.peer===peer && (!old.result || old.result.isConnected)) return;
      if (old) restore(node,old);
      const t={peer,raw,picture,parent:node.parentElement};
      observed.set(node,t);
      let value=isFile?true:(picture?imageCache:textCache).get(raw,peer);
      if (typeof value?.then==='function') {
        try {value=await value;}
        catch {value=null;}
        if (observed.get(node)!==t) return;
        if (!node.isConnected || !chatRoute() || !cfg?.autoDecrypt || peerFrom(node)!==peer ||
            (picture?rawImage(node):node.textContent)!==raw) {
          observed.delete(node);
          if (node.isConnected && chatRoute() && cfg?.autoDecrypt) {enqueue(node);request();}
          return;
        }
        t.parent=node.parentElement;
      }
      if (!value) {
        if (picture) t.missed=true;
        return;
      }
      if (picture && viewerRoute() && node.matches('img.main-area__image,.main-area__image img')) {
        return displayInViewer(node,t,value);
      }
      if (picture) t.localOnly=!!value.localOnly;
      const view=isFile?button('解密已下载的 .ec 附件',e=>{
        e.preventDefault();e.stopPropagation();openFile(peer);
      }):picture?imageView(value,t,()=>loadImage(raw,peer,true),()=>openGallery(node,t)):textView(value,raw,peer,api,cfg);
      if(isFile) view.className='qec-open';
      view.dataset.qecResult='';
      t.result=view;
      completed.set(node,t);
      if(!isFile)node.dataset.qecHidden='';
      if(picture && node.tagName==='IMG')t.parent.classList.add('qec-has-image');
      node.after(view);
    }
    function enqueue(node) {
      if (node.tagName==='IMG' || node.matches('.pic-element')) photos.add(node.closest('.pic-element')||node);
      else candidates.add(node);
    }
    function collect(node) {
      if (!cfg?.autoDecrypt || !node || node.nodeType!==1 || node.closest('[data-qec-result],.qmd-rendered,#qec-toggle')) return;
      if(node.matches(selector)) enqueue(node);
      for(const n of node.querySelectorAll(selector)) enqueue(n);
    }
    // Avoid sending a whole conversation's worth of IPC at once. Hits render synchronously.
    function drain(queue,cache,limit,budget) {
      const start=performance.now();
      for (const node of queue) {
        if (cache.busy>=limit) return; // Completion schedules the next frame.
        queue.delete(node);
        scan(node).catch(()=>observed.delete(node));
        if (performance.now()-start>=budget) break;
      }
      if (queue.size) request();
    }
    function flush() {
      scheduled=false;
      if (disposed) return;
      if (!chatRoute()) {forget();return;}
      for(const [node,t] of completed) {
        if (!node.isConnected || !t.result?.isConnected || node.parentElement!==t.result.parentElement) {
          restore(node,t);
          if(node.isConnected)enqueue(node);
        }
      }
      input();
      drain(candidates,textCache,16,4);
      drain(photos,imageCache,2,2);
    }
    function request() {
      if(!scheduled && !disposed) {scheduled=true;requestAnimationFrame(flush);}
    }
    function refresh() {
      if (chatRoute()) collect(document.body);
      request();
    }
    function viewingCachedPhoto() {
      if (!viewerRoute()) return false;
      const src=document.querySelector('img.main-area__image,.main-area__image img')?.getAttribute('src');
      if (!src) return false;
      try {
        return /[\\/]qwqnt-encrypt-chat[\\/]decryptedImgs[\\/]qec-[sw]-[0-9a-f]{64}-[0-9a-f]{64}\.(?:png|jpg|gif|webp|bmp|avif)(?:[?#]|$)/i.test(decodeURIComponent(src));
      } catch {return false;}
    }
    function setState(state) {
      if (disposed || !state || (cfg && state.rev<=cfg.rev)) return;
      const previous=cfg;
      document.documentElement.style.setProperty('--qec-color',state.mainColor);
      cfg=state;
      if (!previous || previous.keyRev!==cfg.keyRev || previous.autoDecrypt!==cfg.autoDecrypt) {
        const closePreview=(!cfg.autoDecrypt || (previous && previous.keyRev!==cfg.keyRev)) && viewingCachedPhoto();
        clearResults();
        if (closePreview) {window.close();return;}
        refresh();
        return;
      }
      if (previous.cacheMode!==cfg.cacheMode) clearCaches();
      if (previous.isUseTag!==cfg.isUseTag) {
        for (const t of completed.values()) {
          if (t.result.matches('.qec-text')) showOriginal(t.result,t.raw,cfg.isUseTag);
        }
      }
      input();
    }
    const changes=new MutationObserver(list=>{
      if (!chatRoute()) return;
      for(const change of list) {
        const n=change.target.nodeType===1?change.target:change.target.parentElement;
        if(!n || n.closest('[data-qec-result],#qec-toggle,.qmd-rendered'))continue;
        const relevant=n.closest(selector);
        if(relevant && cfg?.autoDecrypt)enqueue(relevant);
        if(change.type==='attributes')collect(n);
        for(const node of change.addedNodes)collect(node);
      }
      request();
    });
    changes.observe(document.body,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['src','data-path','id']});
    document.addEventListener('keydown',e=>{
      if (!chatRoute() || !document.querySelector('.chat-input-area') || e.isComposing || e.repeat ||
          !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code!=='KeyE') return;
      e.preventDefault();e.stopPropagation();toggle();
    },true);
    function wakeImage(event) {
      const img=event.target;
      if (!cfg?.autoDecrypt || img?.tagName!=='IMG' || img.closest('[data-qec-result]')) return;
      const node=img.closest('.pic-element')||img;
      if (!node.matches(picture) || completed.has(node)) return;
      const old=observed.get(node);
      if (old?.missed) observed.delete(node);
      photos.add(node);
      request();
    }
    document.addEventListener('load',wakeImage,true);
    document.addEventListener('error',wakeImage,true);
    window.addEventListener('focus',()=>{
      if (!chatRoute() || !cfg?.autoDecrypt) return;
      for(const n of document.querySelectorAll(picture)) {
        const node=n.closest('.pic-element')||n;
        if (!observed.get(node)?.missed) continue;
        observed.delete(node);
        photos.add(node);
      }
      if (photos.size) request();
    });
    window.addEventListener('hashchange',refresh);
    const off=[api.onChange(setState),api.onClearCache?.(clearCaches),api.onError(toast),api.onProgress(toast)];
    window.addEventListener('pagehide',()=>{
      disposed=true;
      changes.disconnect();
      document.removeEventListener('load',wakeImage,true);
      document.removeEventListener('error',wakeImage,true);
      forget();for(const fn of off) fn?.();
    },{once:true});
    api.state().then(setState).catch(err);
  }

  let settingsStarted=false,chatStarted=false,hooked=false,tries=0,timer;
  const later=()=>{clearTimeout(timer);if (tries++<120) timer=setTimeout(route,100);};
  function route() {
    if (window.RendererEvents && !hooked) {
      hooked=true;
      window.RendererEvents.onSettingsWindowCreated(()=>route());
    }
    if (!settingsRoute() && !chatRoute()) {
      if (!hooked && /^#\/(blank)?$/.test(location.hash)) later();
      return;
    }
    const api=window.qwqntEncryptChat;
    if(!document.body || !api) {later();return;}
    if (settingsRoute() && !settingsStarted) {
      if (!window.PluginSettings?.renderer?.registerPluginSettings) {later();return;}
      settingsStarted=true;
      Promise.resolve(window.PluginSettings.renderer.registerPluginSettings(meta))
        .then(view=>settings(view,api)).catch(e=>{settingsStarted=false;err(e);});
    }
    if (chatRoute() && !chatStarted) {chatStarted=true;chat(api);}
  }
  window.addEventListener('hashchange',route);
  window.navigation?.addEventListener('navigatesuccess',route);
  route();
})();
