'use strict';
const {randomUUID}=require('node:crypto');
const path=require('node:path');

// Only the selected photo may need to be recreated. Other photos in the current
// chat are included if the cache still has their verified paths or source identities.
async function viewerRequest({items,index,peer,lookup,current}) {
  if (!Array.isArray(items) || !items.length || items.length>32 ||
      !Number.isInteger(index) || index<0 || index>=items.length ||
      typeof peer!=='string' || peer.length>128 || !current()) return null;
  const session=randomUUID();
  const media=[];
  let memoryOnly=false;
  async function resolve(i) {
    const item=items[i];
    if (!item || typeof item.src!=='string' || item.src.length>4096 ||
        ![item.width,item.height].every(n=>Number.isSafeInteger(n) && n>0 && n<=100000)) return null;
    if (item.ordinary && i===index) return null;
    const picture=await lookup(item.src,peer,i!==index,!!item.ordinary);
    if (!current()) return null;
    // Both types of path come from the main process, never from renderer metadata.
    const sourcePath=picture?.cacheFile || picture?.carrierFile || picture?.originalFile;
    if (!sourcePath) return null;
    if (picture.carrierFile) memoryOnly=true;
    const originPath='appimg://'+encodeURI(sourcePath.replace(/\\/g,'/')).replace(/#/g,'%23').replace(/\?/g,'%3F');
    const size={width:item.width,height:item.height};
    return {id:session+'_'+i,type:'image',subType:'file',originPath,size,
      thumbs:[{path:originPath,level:750}],
      context:{sourcePath,originPath:sourcePath,fileName:path.basename(sourcePath),
        fileSize:picture.fileSize,picWidth:size.width,picHeight:size.height}};
  }
  const selected=await resolve(index);
  if (!selected) return null;
  media[index]=selected;
  // Limit concurrent metadata checks, particularly on network-backed storage.
  for(let offset=0;offset<items.length;offset+=4) {
    if (!current()) return null;
    await Promise.all(items.slice(offset,offset+4).map(async (_item,n)=>{
      const i=offset+n;
      if(i!==index) media[i]=await resolve(i).catch(()=>null);
    }));
  }
  if (!current()) return null;
  const mediaList=media.filter(Boolean);
  // QQ's preloaded viewer needs the selected poster to leave its hidden state.
  return {businessScene:2,mediaList,index:mediaList.indexOf(selected),mediaViewerOpenId:session,
    poster:{src:selected.originPath,...selected.size},
    // QQ's file actions would copy the 1px carrier when the decrypted image is memory-only.
    supportedOperation:memoryOnly?[]:['save','copy','nativeOpen','openDirOfFile']};
}
module.exports={viewerRequest};
