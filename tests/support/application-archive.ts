import {ZipFile} from 'yazl';
import {createPackage} from '@electron/asar';
import {mkdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {nativeArchiveLayout} from '@ofe/contracts/domain';

export interface FixtureZipEntry{path:string;content:Buffer|string;mode?:number;compress?:boolean;unsafeName?:string;}
export async function fixtureZip(entries:FixtureZipEntry[]){
  const zip=new ZipFile(),chunks:Buffer[]=[];
  const completed=new Promise<Buffer>((resolve,reject)=>{
    zip.outputStream.on('data',(value:Buffer)=>chunks.push(value));zip.outputStream.once('error',reject);zip.once('error',reject);
    zip.outputStream.once('end',()=>resolve(Buffer.concat(chunks)));
  });
  for(const entry of entries)zip.addBuffer(Buffer.isBuffer(entry.content)?entry.content:Buffer.from(entry.content),entry.path,{mode:entry.mode??0o100644,compress:entry.compress??false});
  zip.end();const bytes=await completed;
  for(const entry of entries)if(entry.unsafeName){
    const source=Buffer.from(entry.path),replacement=Buffer.from(entry.unsafeName);
    if(source.length!==replacement.length)throw new Error('Synthetic malicious ZIP names must keep their exact header byte length.');
    let position=0;
    while((position=bytes.indexOf(source,position))>=0){replacement.copy(bytes,position);position+=source.length;}
  }
  return bytes;
}
export async function fixtureApplicationArchive(base:string,platform:'darwin'|'win32'|'linux'='darwin',version='0.3.0',extra:FixtureZipEntry[]=[]){
  const layout=nativeArchiveLayout(platform),source=join(base,`source-${version}`),resources=platform==='darwin'?'Contents/Resources':'resources';
  await mkdir(join(source,'dist'),{recursive:true,mode:0o700});
  await writeFile(join(source,'package.json'),JSON.stringify({name:'@ofe/desktop',productName:'Open Field Engineer',version,main:'dist/main.cjs',license:'MIT'}));
  await writeFile(join(source,'dist','main.cjs'),'console.log("Synthetic fixture only; not a desktop application.");\n');
  const asar=join(base,`app-${version}.asar`);await createPackage(source,asar);
  const entries:FixtureZipEntry[]=[
    {path:`${layout.root}/${layout.executable}`,content:'Synthetic executable fixture; never run.',mode:0o100755},
    {path:`${layout.root}/${resources}/app.asar`,content:await readFile(asar)},
    ...extra,
  ];
  const bytes=await fixtureZip(entries),file=join(base,`application-${version}.zip`);await writeFile(file,bytes,{mode:0o600});
  return{file,bytes,layout,version,platform};
}
export async function fixtureInstalledApplication(base:string,platform:'darwin'|'win32'|'linux'='darwin',version='0.2.0'){
  const layout=nativeArchiveLayout(platform),root=join(base,layout.root),resources=platform==='darwin'?'Contents/Resources':'resources';
  const source=join(base,`installed-source-${version}`);await mkdir(join(source,'dist'),{recursive:true,mode:0o700});
  await writeFile(join(source,'package.json'),JSON.stringify({name:'@ofe/desktop',version,main:'dist/main.cjs',license:'MIT'}));
  await writeFile(join(source,'dist','main.cjs'),'console.log("Synthetic installed fixture; never run.");\n');
  await mkdir(join(root,resources),{recursive:true,mode:0o700});await mkdir(dirname(join(root,layout.executable)),{recursive:true,mode:0o700});
  await writeFile(join(root,layout.executable),`Synthetic ${version} executable; never run.`);await chmod(join(root,layout.executable),0o755);
  await createPackage(source,join(root,resources,'app.asar'));
  return{root,layout,version,platform};
}
