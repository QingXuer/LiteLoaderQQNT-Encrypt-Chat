'use strict';
// Encrypt Chat v3.0.0 wire formats. Based on WJZ_P's aesUtils, cryptoUtils and imageUtils (EPL-2.0).
const { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } = require('node:crypto');
const styles = require('./styles.cjs');

const selectors = Array.from({length:16}, (_, i) => String.fromCharCode(0xfe00 + i));
const GIF = Buffer.from('R0lGODdhAQABAIABAP///wAAACwAAAAAAQABAAACAkQBADs=', 'base64');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const FILE = Buffer.from('QECF\x01');
const LIMIT = 20 * 1024 * 1024;
const IMAGE_LIMIT = 32 * 1024 * 1024;
const SUFFIX = /[\ufe00-\ufe0f]{32,}/u;

function keyFor(config, peer) {
  const row = config.independentKeyList.find(r => r.id === String(peer ?? '').trim());
  const share = (row ? row.key : config.encryptionKey)?.trim();
  if (!share) throw new Error('missing-key');
  return createHash('sha256').update(share, 'utf8').digest();
}

function seal(bytes, key) {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-gcm', key, iv, {authTagLength:16});
  return Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}

function decipher(key,iv,tag) {
  const cipher=createDecipheriv('aes-256-gcm',key,iv,{authTagLength:16});
  cipher.setAuthTag(tag);
  return cipher;
}

function open(bytes, key) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32) return null;
  try {
    const cipher = decipher(key,bytes.subarray(0,16),bytes.subarray(-16));
    return Buffer.concat([cipher.update(bytes.subarray(16,-16)), cipher.final()]);
  } catch { return null; }
}

// Original basex-encoder uses one leading alphabet digit per leading zero byte.
// Its base is exactly 16 here, so the rest can be converted directly in linear time.
function encode(bytes) {
  if (!bytes.length) return '';
  let skip = 0;
  while (skip < bytes.length && bytes[skip] === 0) skip++;
  let result = selectors[0].repeat(skip);
  if (skip === bytes.length) return result;
  if (bytes[skip] < 16) result += selectors[bytes[skip++]];
  for (let i = skip; i < bytes.length; i++) result += selectors[bytes[i] >> 4] + selectors[bytes[i] & 15];
  return result;
}

function decode(text) {
  if (typeof text !== 'string' || text.length > 131072) return null;
  const digits = text.replace(/[^\ufe00-\ufe0f]/g, '');
  let skip = 0;
  while (digits[skip] === selectors[0]) skip++;
  const bytes = Buffer.alloc(skip + Math.ceil((digits.length - skip) / 2));
  let n = skip;
  if ((digits.length - skip) % 2) bytes[n++] = digits.charCodeAt(skip++) & 15;
  for (let i = skip; i < digits.length; i += 2) {
    bytes[n++] = (digits.charCodeAt(i) & 15) * 16 + (digits.charCodeAt(i+1) & 15);
  }
  return bytes;
}

function encryptText(text, key, styleName) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 60000) throw new Error('bad-text');
  const style = styles[styleName] ?? styles.Neko;
  const count = randomInt(style.length[0], style.length[1]+1);
  let label = '';
  for (let i = 0; i < count; i++) label += style.content[randomInt(style.content.length)];
  return encode(seal(Buffer.from(text), key)) + label.trim();
}

function decryptText(text, key) {
  if (typeof text !== 'string' || !SUFFIX.test(text)) return null;
  const raw = open(decode(text), key);
  return raw ? raw.toString('utf8') : null;
}

function hasHeader(bytes, header) {
  return Buffer.isBuffer(bytes) && bytes.length >= header.length + 32 && bytes.subarray(0, header.length).equals(header);
}
function encryptImage(bytes, key) { return Buffer.concat([GIF, seal(bytes, key)]); }
function decryptImage(bytes, key) { return hasHeader(bytes, GIF) ? open(bytes.subarray(GIF.length), key) : null; }

// The preview path can yield between reads. Keep all output private until GCM verification
// succeeds, and avoid keeping a second full-size copy of the encrypted picture in memory.
async function decryptPreview(fd,size,key) {
  const start=GIF.length+16, length=size-start-16;
  if (length<=0 || length>IMAGE_LIMIT) return null;
  const header=Buffer.alloc(start), tag=Buffer.alloc(16);
  if ((await fd.read(header,0,start,0)).bytesRead!==start || !header.subarray(0,GIF.length).equals(GIF)) return null;
  if ((await fd.read(tag,0,16,size-16)).bytesRead!==16) return null;
  const cipher=decipher(key,header.subarray(GIF.length),tag);
  const chunk=Buffer.allocUnsafe(Math.min(1024*1024,length));
  const plain=Buffer.allocUnsafeSlow(length);
  let written=0;
  for (let pos=0;pos<length;) {
    const {bytesRead}=await fd.read(chunk,0,Math.min(chunk.length,length-pos),start+pos);
    if (!bytesRead) return null;
    written+=cipher.update(chunk.subarray(0,bytesRead)).copy(plain,written);
    pos+=bytesRead;
  }
  try {written+=cipher.final().copy(plain,written);}
  catch {return null;}
  return written===length?plain:null;
}

function imageType(bytes) {
  if (!bytes) return null;
  if (bytes.subarray(0, 8).equals(PNG.subarray(0,8))) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') return 'image/webp';
  if (bytes.toString('ascii',0,2) === 'BM') return 'image/bmp';
  if (/^ftyp(?:avif|avis)$/.test(bytes.toString('ascii',4,12))) return 'image/avif';
  return null;
}

function fileName(raw) {
  let name = String(raw ?? '').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '_')
    .slice(0,150).trim().replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)) name = '_' + name;
  return name || 'attachment.bin';
}

// For QQ file transport both the filename and its content are authenticated.
function encryptFile(bytes, name, key) {
  if (!Buffer.isBuffer(bytes) || bytes.length > LIMIT) throw new Error('file-size');
  const utf8 = Buffer.from(fileName(name));
  const size = Buffer.alloc(2);
  size.writeUInt16BE(utf8.length);
  return Buffer.concat([FILE, seal(Buffer.concat([size, utf8, bytes]), key)]);
}

function decryptFile(bytes, key) {
  if (!hasHeader(bytes, FILE) || bytes.length > LIMIT + 2048) return null;
  const data = open(bytes.subarray(FILE.length), key);
  if (!data || data.length < 3) return null;
  const n = data.readUInt16BE(0);
  if (!n || n > 1024 || n + 2 > data.length || data.length > n + 2 + LIMIT) return null;
  return {name:fileName(data.toString('utf8', 2, n+2)), data:data.subarray(n+2)};
}

function oldFileInfo(text) {
  if (!text || !text.startsWith('{') || !text.includes('ec-encrypted-file')) return null;
  try {
    const item = JSON.parse(text);
    if (item.type !== 'ec-encrypted-file') return null;
    const info = {name:fileName(item.fileName), url:''};
    if (item.transport==='qlogo-v1' && /^[0-9a-f]{64}$/.test(item.digest)) {
      info.cloud=true;
      info.digest=item.digest;
      info.size=Number(item.fileSize);
    }
    try {
      const url = new URL(item.fileUrl);
      if (url.protocol === 'https:' && !url.username && !url.password) info.url = url.href;
    } catch { /* No automatic downloads or navigation from untrusted metadata. */ }
    return info;
  } catch { return null; }
}
module.exports = {GIF, PNG, FILE, LIMIT, IMAGE_LIMIT, keyFor, seal, open, encode, decode,
  encryptText, decryptText, encryptImage, decryptImage, decryptPreview, hasHeader, imageType,
  encryptFile, decryptFile, fileName, oldFileInfo};
