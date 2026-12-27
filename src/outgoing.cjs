'use strict';
const wire = require('./codec.cjs');
const SEND='nodeIKernelMsgService/sendMsg';

function transformed(payload, settings, media) {
  const rows=payload?.msgElements;
  if (!Array.isArray(rows) || !rows.length) throw new Error('bad-message');
  const peer=payload?.peer?.peerUid;
  if (!peer) throw new Error('bad-message');
  const key=wire.keyFor(settings,peer);
  // Do not touch the original elements until every attachment and all text have succeeded.
  return rows.map(row=>{
    switch (Number(row?.elementType)) {
      case 1: {
        const t=row.textElement;
        if (!t || typeof t.content!=='string') throw new Error('bad-message');
        if ((t.atUid && t.atUid!=='0') || (t.atNtUid && t.atNtUid!=='0') || Number(t.atType)>0) return row;
        if (!t.content || wire.decryptText(t.content,key)!==null) return row;
        return {...row,textElement:{...t, content:wire.encryptText(t.content,key,settings.currentStyleName)}};
      }
      case 2: return {...row,picElement:media.forImage(row.picElement,key,peer,settings.imageSummary)};
      case 3: return {...row,fileElement:media.forFile(row.fileElement,key)};
      case 6: // native QQ face
      case 7: // quoted-message reference, not newly composed text
        return row;
      default: throw new Error('unsupported');
    }
  });
}

function intercept(store, media, notify, queueCloud) {
  return (event,_sync,channel,args)=>{
    const packet=args?.[1];
    const cmdName=packet?.cmdName ?? packet?.[0];
    if (cmdName!==SEND) return;
    try {
      const config=store.read();
      if (!config.activeEC) return;
      const request=packet.payload?.[0] ?? packet[1];
      if (queueCloud?.({event,channel,head:args[0],packet,payload:request,cfg:config})) return {action:'block'};
      request.msgElements=transformed(request,config,media);
    } catch (error) {
      // QwQNT dispatch is synchronous. Returning a Promise or throwing here may let the original request through.
      try { notify(event,channel,args?.[0],error.message); } catch { /* keep blocked */ }
      return {action:'block'};
    }
  };
}

module.exports={intercept,transformed,SEND};
