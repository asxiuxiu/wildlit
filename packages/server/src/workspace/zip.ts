import { closeSync, createWriteStream, fstatSync, openSync, readSync, writeSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw, deflateRawSync, inflateRawSync } from 'node:zlib';

export { crc32 };
export class ZipError extends Error {}

/**
 * 单卷、无加密、无注释，包含 manifest.json、workspace.db、settings.json。
 * 小文件沿用 DEFLATE。大数据库分块直接存储，在末尾写目录，跨过 4 GiB 时启用 ZIP64。
 */
export interface ZipEntry { name:string; data:Buffer }
const MAX32 = 0xffffffff;
const BLOCK = 1024 * 1024;
const METADATA_LIMIT = 4 * BLOCK;
const corrupt = () => new ZipError('备份文件目录损坏');
const invalid = (name:string) => new ZipError('文件「' + name + '」校验失败，备份可能已损坏');

function zip64(fields: number[]) {
  if (!fields.length) return Buffer.alloc(0);
  const extra = Buffer.alloc(4 + fields.length * 8);
  extra.writeUInt16LE(1);
  extra.writeUInt16LE(fields.length * 8,2);
  fields.forEach((n,i) => extra.writeBigUInt64LE(BigInt(n),4 + 8 * i));
  return extra;
}

function headers(name:string, offset:number, size:number, compressed:number, method:number, crc:number, date:Date, force64=false) {
  const file = Buffer.from(name);
  const big = force64 || size >= MAX32 || compressed >= MAX32;
  const far = offset >= MAX32;
  const sizes = big ? [size,compressed] : [];
  const extra = zip64(sizes);
  const centralExtra = far ? zip64([...sizes,offset]) : extra;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(big || far ? 45 : 20,4);
  local.writeUInt16LE(0x0800,6);
  local.writeUInt16LE(method,8);
  local.writeUInt16LE((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),10);
  local.writeUInt16LE(((date.getFullYear()-1980) << 9) | ((date.getMonth()+1) << 5) | date.getDate(),12);
  local.writeUInt32LE(crc,14);
  local.writeUInt32LE(big ? MAX32 : compressed,18);
  local.writeUInt32LE(big ? MAX32 : size,22);
  local.writeUInt16LE(file.length,26);
  local.writeUInt16LE(extra.length,28);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(45,4);
  local.copy(central,6,4,28);
  central.writeUInt16LE(centralExtra.length,30);
  central.writeUInt32LE(far ? MAX32 : offset,42);
  return { local:Buffer.concat([local,file,extra]), central:Buffer.concat([central,file,centralExtra]) };
}

function directory(entries:Buffer[], offset:number, force64=false) {
  const length = entries.reduce((n,b) => n + b.length,0);
  const big = force64 || offset >= MAX32;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length,8);
  end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(length,12);
  end.writeUInt32LE(big ? MAX32 : offset,16);
  if (!big) return Buffer.concat([...entries,end]);
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50);
  record.writeBigUInt64LE(44n,4);
  record.writeUInt16LE(45,12);
  record.writeUInt16LE(45,14);
  record.writeBigUInt64LE(BigInt(entries.length),24);
  record.writeBigUInt64LE(BigInt(entries.length),32);
  record.writeBigUInt64LE(BigInt(length),40);
  record.writeBigUInt64LE(BigInt(offset),48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50);
  locator.writeBigUInt64LE(BigInt(offset + length),8);
  locator.writeUInt32LE(1,16);
  return Buffer.concat([...entries,record,locator,end]);
}

function compressedEntry(entry:ZipEntry, offset:number, date:Date) {
  const compressed = deflateRawSync(entry.data);
  const pair = headers(entry.name,offset,entry.data.length,compressed.length,8,crc32(entry.data),date);
  return { data:Buffer.concat([pair.local,compressed]),central:pair.central };
}

export function writeZip(entries:ZipEntry[], when = new Date()) {
  const data:Buffer[] = [];
  const centers:Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const item = compressedEntry(entry,offset,when);
    data.push(item.data);
    centers.push(item.central);
    offset += item.data.length;
  }
  return Buffer.concat([...data,directory(centers,offset)]);
}

function fill(fd:number, target:Buffer, position:number) {
  let n = 0;
  while (n < target.length) {
    const count = readSync(fd,target,n,target.length - n,position + n);
    if (!count) throw corrupt();
    n += count;
  }
  return target;
}

/** 手动备份每块让出事件循环；启动和同步前的调用方可同步迭代至完成。 */
export function* packWorkspace(path:string, dbFile:string, manifest:Buffer, settings:Buffer, force64=false) {
  const input = openSync(dbFile,'r');
  try {
    const output = openSync(path,'wx',0o600);
    try {
      function put(bytes:Buffer, at:number) {
        let n = 0;
        while (n < bytes.length) {
          const count = writeSync(output,bytes,n,bytes.length - n,at + n);
          if (!count) throw new ZipError('备份写入失败，请检查磁盘可用空间');
          n += count;
        }
      }
      const size = fstatSync(input).size;
      const head = { name:'manifest.json',data:manifest };
      const tail = { name:'settings.json',data:settings };
      if (!force64 && size <= 4 * BLOCK) {
        put(writeZip([head,{ name:'workspace.db',data:fill(input,Buffer.allocUnsafe(size),0) },tail]),0);
        return;
      }
      const date = new Date();
      const first = compressedEntry(head,0,date);
      put(first.data,0);
      const start = first.data.length;
      const dbHeader = (crc:number) => headers('workspace.db',start,size,size,0,crc,date,force64);
      const body = start + dbHeader(0).local.length;
      const scratch = Buffer.allocUnsafe(BLOCK);
      let crc = 0;
      for (let n=0; n<size; n+=BLOCK) {
        const chunk = fill(input,scratch.subarray(0,Math.min(BLOCK,size-n)),n);
        crc = crc32(chunk,crc);
        put(chunk,body+n);
        yield;
      }
      const db = dbHeader(crc);
      put(db.local,start);
      const last = compressedEntry(tail,body + size,date);
      put(last.data,body + size);
      put(directory([first.central,db.central,last.central],body + size + last.data.length,force64),body + size + last.data.length);
    } finally { closeSync(output); }
  } finally { closeSync(input); }
}

type Read = (offset:number, length:number) => Buffer;
type Entry = { name:string; offset:number; length:number; size:number; crc:number; method:number };

function index(length:number, get:Read) {
  function read(offset:number, size:number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + size > length) throw corrupt();
    return get(offset,size);
  }
  let boundary = length - 22;
  const end = read(boundary,22);
  if (end.readUInt32LE() !== 0x06054b50) throw corrupt();
  const count = end.readUInt16LE(10);
  if (count > 3) throw corrupt();
  let start = end.readUInt32LE(16);
  if (start === MAX32) {
    const locator = read(boundary - 20,20);
    if (locator.readUInt32LE() !== 0x07064b50) throw corrupt();
    boundary -= 76;
    if (Number(locator.readBigUInt64LE(8)) !== boundary) throw corrupt();
    const record = read(boundary,56);
    if (record.readUInt32LE() !== 0x06064b50 || Number(record.readBigUInt64LE(32)) !== count) throw corrupt();
    start = Number(record.readBigUInt64LE(48));
  }
  if (boundary - start !== end.readUInt32LE(12)) throw corrupt();
  const files = new Map<string,Entry>();
  let cursor = start;
  for (let i=0;i<count;i++) {
    const central = read(cursor,46);
    if (central.readUInt32LE() !== 0x02014b50 || (central.readUInt16LE(8) & 1)) throw corrupt();
    const method = central.readUInt16LE(10);
    if (method !== 0 && method !== 8) throw new ZipError('不支持的压缩方式');
    const crc = central.readUInt32LE(16);
    const nameSize = central.readUInt16LE(28);
    const extraSize = central.readUInt16LE(30);
    const name = read(cursor + 46,nameSize).toString('utf8');
    if (files.has(name)) throw corrupt();
    const extra = read(cursor + 46 + nameSize,extraSize);
    let at = 4;
    function field(pos:number) {
      const n = central.readUInt32LE(pos);
      if (n !== MAX32) return n;
      if (extra.length < at + 8 || extra.readUInt16LE() !== 1) throw corrupt();
      const big = Number(extra.readBigUInt64LE(at));
      at += 8;
      if (!Number.isSafeInteger(big)) throw corrupt();
      return big;
    }
    const size = field(24);
    const compressed = field(20);
    const local = field(42);
    const header = read(local,30);
    if (header.readUInt32LE() !== 0x04034b50 || header.readUInt16LE(8) !== method || header.readUInt32LE(14) !== crc ||
        header.readUInt16LE(26) !== nameSize || read(local + 30,nameSize).toString('utf8') !== name) throw corrupt();
    const offset = local + 30 + nameSize + header.readUInt16LE(28);
    if (offset + compressed > start || (!method && compressed !== size)) throw corrupt();
    files.set(name,{ name,offset,length:compressed,size,crc,method });
    cursor += 46 + nameSize + extraSize + central.readUInt16LE(32);
  }
  if (cursor !== boundary) throw corrupt();
  return files;
}

function unpack(entry:Entry, raw:Buffer) {
  const data = entry.method ? inflateRawSync(raw,{ maxOutputLength:Math.max(1,entry.size) }) : raw;
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw invalid(entry.name);
  return data;
}

/** 小型内存归档的兼容接口。业务侧通过文件目录按需读取。 */
export function readZip(buffer:Buffer) {
  const entries = index(buffer.length,(at,n) => buffer.subarray(at,at + n));
  const files = new Map<string,Buffer>();
  for (const [name,item] of entries) files.set(name,unpack(item,buffer.subarray(item.offset,item.offset+item.length)));
  return files;
}

export function openWorkspaceArchive(path:string) {
  const fd = openSync(path,'r');
  try {
    const read:Read = (offset,length) => fill(fd,Buffer.allocUnsafe(length),offset);
    const entries = index(fstatSync(fd).size,read);
    return {
      count:entries.size,
      close:() => closeSync(fd),
      metadata(name:'manifest.json' | 'settings.json') {
        const item = entries.get(name);
        if (!item) return;
        if (item.length > METADATA_LIMIT || item.size > METADATA_LIMIT) throw corrupt();
        return unpack(item,read(item.offset,item.length));
      },
      async extract(target:string) {
        const db = entries.get('workspace.db');
        if (!db || !db.size) throw new ZipError('缺少 workspace.db');
        let total = 0;
        let crc = 0;
        const verify = new Transform({
          transform(chunk:Buffer,_,done) {
            total += chunk.length;
            if (total > db.size) return done(invalid(db.name));
            crc = crc32(chunk,crc);
            done(null,chunk);
          },
        });
        function* blocks(item:Entry) {
          for (let n=0; n<item.length; n+=BLOCK) yield read(item.offset+n,Math.min(BLOCK,item.length-n));
        }
        const source = Readable.from(blocks(db),{ objectMode:false });
        const output = createWriteStream(target,{ flags:'wx',mode:0o600 });
        if (db.method) await pipeline(source,createInflateRaw(),verify,output);
        else await pipeline(source,verify,output);
        if (total !== db.size || crc !== db.crc) throw invalid(db.name);
      },
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
