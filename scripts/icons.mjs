import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';

const svg=await readFile('apps/web/public/sunflower.svg','utf8');
const directory='apps/desktop/assets';
await mkdir(directory,{recursive:true});
const browser=await chromium.launch();
const images=new Map();
try{
  const page=await browser.newPage({deviceScaleFactor:1});
  await page.route('**/*',(route)=>route.abort());
  for(const size of[128,256,512,1024]){
    await page.setViewportSize({width:size,height:size});
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`);
    images.set(size,await page.screenshot({omitBackground:true}));
  }
}finally{await browser.close();}
await writeFile(`${directory}/sunflower.png`,images.get(512));

const chunks=[];
for(const [size,type]of[[128,'ic07'],[256,'ic08'],[512,'ic09'],[1024,'ic10']]){
  const image=images.get(size);const header=Buffer.alloc(8);
  header.write(type);header.writeUInt32BE(image.length+8,4);
  chunks.push(header,image);
}
const header=Buffer.alloc(8);header.write('icns');
header.writeUInt32BE(8+chunks.reduce((total,chunk)=>total+chunk.length,0),4);
await writeFile(`${directory}/sunflower.icns`,Buffer.concat([header,...chunks]));

const png=images.get(256);const ico=Buffer.alloc(22);
ico.writeUInt16LE(1,2);ico.writeUInt16LE(1,4);
ico.writeUInt16LE(1,10);ico.writeUInt16LE(32,12);
ico.writeUInt32LE(png.length,14);ico.writeUInt32LE(22,18);
await writeFile(`${directory}/sunflower.ico`,Buffer.concat([ico,png]));
console.log('Generated sunflower PNG, macOS ICNS and Windows ICO from the canonical SVG.');
