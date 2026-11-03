import {parentPort,workerData} from 'node:worker_threads';
import {unzipSync} from 'fflate';
import {XMLParser} from 'fast-xml-parser';
import {parse} from 'csv-parse/sync';
import readWorkbook from 'read-excel-file/node';
import {extractText,getDocumentProxy} from 'unpdf';
import {z} from 'zod';

const data=z.object({filename:z.string(),bytes:z.instanceof(Uint8Array)}).parse(workerData);
const buffer=Buffer.from(data.bytes);
const extension=data.filename.split('.').at(-1)?.toLowerCase();
let text:string;let tables:{name:string;rows:string[][]}[]=[];
if(extension==='txt'||extension==='md')text=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
else if(extension==='csv'){
  const rows:unknown=parse(buffer,{bom:true,skip_empty_lines:true,max_record_size:40_000,relax_column_count:true});
  tables=[{name:data.filename,rows:z.array(z.array(z.string())).max(1001).parse(rows)}];
  text=tables[0]!.rows.map((row)=>row.join('\t')).join('\n');
}else if(extension==='docx'||extension==='xlsx'){
  let total=0;let count=0;
  unzipSync(data.bytes,{filter:(file)=>{
    total+=file.originalSize;count++;
    if(total>20_000_000||file.originalSize>5_000_000||count>3000)throw new Error('Expanded document limit exceeded.');
    return false;
  }});
  if(extension==='xlsx'){
    const sheets=await readWorkbook(buffer);
    if(sheets.length>30)throw new Error('Too many worksheets.');
    tables=sheets.map((sheet)=>({name:sheet.sheet,rows:sheet.data.map((row)=>row.map((cell)=>cell instanceof Date?cell.toISOString():cell===null?'':String(cell)))}));
    if(tables.some((table)=>table.rows.length>1001||table.rows.some((row)=>row.length>100)))throw new Error('Spreadsheet row/column limit exceeded.');
    text=tables.map((table)=>`${table.name}\n${table.rows.map((row)=>row.join('\t')).join('\n')}`).join('\n\n');
  }else{
    const files=unzipSync(data.bytes,{filter:(file)=>file.name==='word/document.xml'});
    const document=files['word/document.xml'];if(!document)throw new Error('DOCX body not found.');
    const nodes:unknown=new XMLParser({removeNSPrefix:true,preserveOrder:true,ignoreAttributes:true,parseTagValue:false,processEntities:false}).parse(new TextDecoder().decode(document));
    const parts:string[]=[];
    function visit(node:unknown,depth=0){
      if(depth>80)throw new Error('DOCX nesting limit exceeded.');
      if(Array.isArray(node)){for(const child of node)visit(child,depth+1);return;}
      if(!node||typeof node!=='object')return;
      for(const [key,value]of Object.entries(node)){
        if(key==='#text'&&typeof value==='string')parts.push(value);
        else if(key==='br')parts.push('\n');
        else if(key==='tab')parts.push('\t');
        else{visit(value,depth+1);if(key==='p')parts.push('\n');}
      }
    }
    visit(nodes);text=parts.join('');
  }
}else if(extension==='pdf'){
  const pdf=await getDocumentProxy(data.bytes,{useSystemFonts:true,disableFontFace:true,disableAutoFetch:true});
  try{
    if(pdf.numPages>200)throw new Error('PDF exceeds 200 pages.');
    text=(await extractText(pdf,{mergePages:true})).text;
  }finally{await pdf.loadingTask.destroy();}
}else throw new Error('Unsupported file.');
if(!text.trim()||Buffer.byteLength(text)>500_000)throw new Error('The extracted text is empty or exceeds 500 KB. Scanned PDFs require OCR before upload.');
parentPort?.postMessage({text,tables});
