import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,rm,readFile,readdir,writeFile,lstat,readlink,symlink} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {extractApplicationArchive,readApplicationVersion,validateApplicationArchivePath,hashApplicationTree,applicationArchiveLimits} from '../../packages/platform/src/application-archive';
import {fixtureApplicationArchive,fixtureZip} from '../support/application-archive';
import {nativeArchiveLayout} from '@ofe/contracts/domain';

describe('bounded application ZIP extraction without filesystem authority from entries',()=>{
  let base:string;
  beforeEach(async()=>{base=await mkdtemp(join(tmpdir(),'ofe-application-archive-'));});
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  it.each(['darwin','win32','linux']as const)('extracts the exact %s layout and verifies its real embedded version',async platform=>{
    const fixture=await fixtureApplicationArchive(base,platform);
    const extracted=await extractApplicationArchive(fixture.file,base,fixture.layout);
    expect(await readApplicationVersion(extracted.application,platform)).toBe('0.3.0');
    expect(await readFile(join(extracted.application,fixture.layout.executable),'utf8')).toContain('Synthetic executable');
    if(process.platform!=='win32')expect((await lstat(join(extracted.application,fixture.layout.executable))).mode&0o111).not.toBe(0);
  });
  it.each([
    ['xx/escape','../escape'],['xx\\escape','..\\escape'],
  ])('rejects malicious entry %s without leaving extraction staging or escaping its root',async(path,unsafeName)=>{
    const file=join(base,'malicious.zip');await writeFile(file,await fixtureZip([{path:path.replaceAll('\\','/'),unsafeName,content:'Synthetic malicious entry'}]));
    await expect(extractApplicationArchive(file,base,nativeArchiveLayout('darwin'))).rejects.toMatchObject({code:'OFE_UPDATE_ARCHIVE'});
    expect((await readdir(base)).filter(name=>name.startsWith('.extract-'))).toEqual([]);
  });
  it('rejects absolute/drive paths in the pure validator without targeting any real external file',async()=>{
    for(const name of['/absolute','C:/escape','\\\\server\\share','Open Field Engineer.app/../outside'])expect(()=>validateApplicationArchivePath(name,'Open Field Engineer.app')).toThrow();
    const unsafeName=join(base,'escaped-absolute').replaceAll('\\','/'),file=join(base,'absolute.zip');
    await writeFile(file,await fixtureZip([{path:'x'.repeat(Buffer.byteLength(unsafeName)),unsafeName,content:'Synthetic absolute-path fixture'}]));
    await expect(extractApplicationArchive(file,base,nativeArchiveLayout('darwin'))).rejects.toMatchObject({code:'OFE_UPDATE_ARCHIVE'});
    await expect(lstat(join(base,'escaped-absolute'))).rejects.toMatchObject({code:'ENOENT'});
  });
  it('preserves bounded internal framework symlinks but rejects targets outside the application',async()=>{
    const layout=nativeArchiveLayout('darwin'),extra=[
      {path:`${layout.root}/Contents/Frameworks/Example.framework/Versions/A/Example`,content:'Synthetic framework'},
      {path:`${layout.root}/Contents/Frameworks/Example.framework/Versions/Current`,content:'A',mode:0o120777},
      {path:`${layout.root}/Contents/Frameworks/Example.framework/Example`,content:'Versions/Current/Example',mode:0o120777},
    ],fixture=await fixtureApplicationArchive(base,'darwin','0.3.0',extra),extracted=await extractApplicationArchive(fixture.file,base,layout);
    expect(await readlink(join(extracted.application,'Contents/Frameworks/Example.framework/Versions/Current'))).toBe('A');
    expect(await readFile(join(extracted.application,'Contents/Frameworks/Example.framework/Example'),'utf8')).toBe('Synthetic framework');
    const malicious=join(base,'link-outside.zip');await writeFile(malicious,await fixtureZip([{path:`${layout.root}/outside`,content:'../../outside',mode:0o120777}]));
    await expect(extractApplicationArchive(malicious,base,layout)).rejects.toMatchObject({code:'OFE_UPDATE_ARCHIVE'});
  });
  it('pins real application bytes and mode changes in a bounded staged-tree snapshot',async()=>{
    const fixture=await fixtureApplicationArchive(base),extracted=await extractApplicationArchive(fixture.file,base,fixture.layout),original=await hashApplicationTree(extracted.application);
    expect(await hashApplicationTree(extracted.application)).toEqual(original);
    await writeFile(join(extracted.application,fixture.layout.executable),'Synthetic changed executable bytes.');
    expect((await hashApplicationTree(extracted.application)).sha256).not.toBe(original.sha256);
  });
  it.skipIf(process.platform==='win32')('canonicalizes trusted ancestor aliases while still rejecting an application-root symlink',async()=>{
    const layout=nativeArchiveLayout('darwin'),fixture=await fixtureApplicationArchive(base,'darwin','0.3.0',[{path:`${layout.root}/Contents/Resources/package-link`,content:'app.asar',mode:0o120777}]);
    const extracted=await extractApplicationArchive(fixture.file,base,layout),expected=await hashApplicationTree(extracted.application),alias=join(base,'ancestor-alias');
    await symlink(dirname(extracted.application),alias,'dir');
    expect(await hashApplicationTree(join(alias,layout.root))).toEqual(expected);
    const direct=join(base,'root-alias');await symlink(extracted.application,direct,'dir');
    await expect(hashApplicationTree(direct)).rejects.toMatchObject({code:'OFE_UPDATE_ARCHIVE'});
  });
  it.each([
    ['Open Field Engineer.app/same','Open Field Engineer.app/same'],
    ['Open Field Engineer.app/Example','Open Field Engineer.app/example'],
    ['Open Field Engineer.app/Folder/a','Open Field Engineer.app/folder/b'],
  ])('rejects duplicate or case-colliding entries and ancestors: %s / %s',async(first,second)=>{
    const file=join(base,'collision.zip');await writeFile(file,await fixtureZip([{path:first,content:'Synthetic first'},{path:second,content:'Synthetic second'}]));
    await expect(extractApplicationArchive(file,base,nativeArchiveLayout('darwin'))).rejects.toThrow(/Duplicate|case-colliding/);
    expect((await readdir(base)).filter(name=>name.startsWith('.extract-'))).toEqual([]);
  });
  it('rejects cyclic links, special files and encrypted entries without trusting their signed-container status',async()=>{
    const root='Open Field Engineer.app';
    const fixtures=[
      await fixtureZip([{path:`${root}/a`,content:'b',mode:0o120777},{path:`${root}/b`,content:'a',mode:0o120777}]),
      await fixtureZip([{path:`${root}/device`,content:'Synthetic device',mode:0o020600}]),
    ];
    const encrypted=await fixtureZip([{path:`${root}/entry`,content:'Synthetic encrypted entry'}]);
    encrypted.writeUInt16LE(encrypted.readUInt16LE(6)|1,6);const central=encrypted.indexOf(Buffer.from('504b0102','hex'));encrypted.writeUInt16LE(encrypted.readUInt16LE(central+8)|1,central+8);fixtures.push(encrypted);
    for(let index=0;index<fixtures.length;index++){
      const file=join(base,`unsupported-${index}.zip`);await writeFile(file,fixtures[index]!);
      await expect(extractApplicationArchive(file,base,nativeArchiveLayout('darwin'))).rejects.toMatchObject({code:'OFE_UPDATE_ARCHIVE'});
    }
    expect((await readdir(base)).filter(name=>name.startsWith('.extract-'))).toEqual([]);
  });
  it('validates actual expanded CRC and rejects corrupt/truncated containers',async()=>{
    const fixture=await fixtureApplicationArchive(base),bytes=Buffer.from(fixture.bytes),central=bytes.indexOf(Buffer.from('504b0102','hex'));
    bytes.writeUInt32LE(0x12345678,14);bytes.writeUInt32LE(0x12345678,central+16);
    const corrupt=join(base,'bad-crc.zip');await writeFile(corrupt,bytes);
    await expect(extractApplicationArchive(corrupt,base,fixture.layout)).rejects.toThrow(/CRC/);
    const truncated=join(base,'truncated.zip');await writeFile(truncated,fixture.bytes.subarray(0,fixture.bytes.length-10));
    await expect(extractApplicationArchive(truncated,base,fixture.layout)).rejects.toMatchObject({code:'OFE_UPDATE_ARCHIVE'});
  });
  it('rejects measured compression expansion and an over-budget central-directory entry count',async()=>{
    const layout=nativeArchiveLayout('darwin'),compressed=await fixtureZip([{path:`${layout.root}/bomb`,content:Buffer.alloc(262_144,65),compress:true}]);
    const central=compressed.indexOf(Buffer.from('504b0102','hex'));
    expect(compressed.readUInt32LE(central+24)/compressed.readUInt32LE(central+20)).toBeGreaterThan(applicationArchiveLimits.compressionRatio);
    const bomb=join(base,'expansion.zip');await writeFile(bomb,compressed);
    await expect(extractApplicationArchive(bomb,base,layout)).rejects.toThrow(/compression expansion/);
    const count=await fixtureZip([{path:`${layout.root}/entry`,content:'Synthetic entry'}]),end=count.length-22;
    count.writeUInt16LE(applicationArchiveLimits.entries+1,end+8);count.writeUInt16LE(applicationArchiveLimits.entries+1,end+10);
    const excessive=join(base,'entry-count.zip');await writeFile(excessive,count);
    await expect(extractApplicationArchive(excessive,base,layout)).rejects.toThrow(/entry count/);
  });
  it('preflights the entire declared expansion budget before decompressing or materializing any member',async()=>{
    const layout=nativeArchiveLayout('darwin'),bytes=await fixtureZip(Array.from({length:5},(_,index)=>({path:`${layout.root}/entry-${index}`,content:Buffer.alloc(3_000_000,65)})));
    let position=0,count=0;
    while((position=bytes.indexOf(Buffer.from('504b0102','hex'),position))>=0){
      bytes.writeUInt16LE(8,position+10);bytes.writeUInt32LE(applicationArchiveLimits.fileBytes,position+24);position+=46;count++;
    }
    expect(count*applicationArchiveLimits.fileBytes).toBeGreaterThan(applicationArchiveLimits.totalBytes);
    const file=join(base,'declared-total.zip');await writeFile(file,bytes);
    await expect(extractApplicationArchive(file,base,layout)).rejects.toThrow(/total-byte budget/);
    expect((await readdir(base)).filter(name=>name.startsWith('.extract-'))).toEqual([]);
  });
  it('cancels extraction between actual entries and removes only its owned staging',async()=>{
    const fixture=await fixtureApplicationArchive(base),controller=new AbortController();
    const unrelated=join(base,'unrelated.txt');await writeFile(unrelated,'Synthetic unrelated file');
    await expect(extractApplicationArchive(fixture.file,base,fixture.layout,{signal:controller.signal,progress:()=>controller.abort(new DOMException('Synthetic cancellation','AbortError'))})).rejects.toMatchObject({name:'AbortError'});
    expect((await readdir(base)).filter(name=>name.startsWith('.extract-'))).toEqual([]);expect(await readFile(unrelated,'utf8')).toBe('Synthetic unrelated file');
  });
  it('bounds the ASAR header allocation and refuses manifests outside the fixed packed application',async()=>{
    const fixture=await fixtureApplicationArchive(base),extracted=await extractApplicationArchive(fixture.file,base,fixture.layout),path=join(extracted.application,'Contents/Resources/app.asar');
    const header=Buffer.alloc(16);header.writeUInt32LE(4,0);header.writeUInt32LE(applicationArchiveLimits.asarHeaderBytes+1,4);await writeFile(path,header);
    await expect(readApplicationVersion(extracted.application,'darwin')).rejects.toThrow(/header.*budget/);
  });
});
