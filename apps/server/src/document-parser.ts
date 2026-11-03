import {Worker} from 'node:worker_threads';
import {existsSync} from 'node:fs';
import {z} from 'zod';
import {OperationError,logFailure} from './errors.js';

export const parsedDocumentSchema=z.object({text:z.string().max(500_000),tables:z.array(z.object({name:z.string(),rows:z.array(z.array(z.string().max(40_000))).max(1001)})).max(30)});
export type ParsedDocument=z.infer<typeof parsedDocumentSchema>;
export async function parseDocument(filename:string,bytes:Uint8Array):Promise<ParsedDocument>{
  if(!/\.(txt|md|csv|pdf|docx|xlsx)$/i.test(filename)||bytes.byteLength<1||bytes.byteLength>8_000_000)throw new OperationError('OFE_DOCUMENT_FORMAT','Upload TXT, Markdown, CSV, PDF, DOCX or XLSX, between 1 byte and 8 MB.');
  if(/\.pdf$/i.test(filename)&&!Buffer.from(bytes.subarray(0,1024)).includes(Buffer.from('%PDF-')))throw new OperationError('OFE_DOCUMENT_PARSE','PDF parsing rejected a file with no PDF header.',422);
  const built=new URL('./document-worker.js',import.meta.url);
  const worker=new Worker(existsSync(built)?built:new URL('./document-worker.ts',import.meta.url),{
    workerData:{filename,bytes},resourceLimits:{maxOldGenerationSizeMb:256},env:{},
    execArgv:existsSync(built)?[]:['--import','tsx'],
  });
  return new Promise((resolve,reject)=>{
    let finished=false;
    const finish=(error?:unknown,value?:unknown)=>{
      if(finished)return;finished=true;clearTimeout(timeout);
      void worker.terminate().catch((failure)=>logFailure('Document worker cleanup',failure));
      if(error){reject(error);return;}
      const parsed=parsedDocumentSchema.safeParse(value);
      if(!parsed.success){reject(new OperationError('OFE_DOCUMENT_PARSE','The file could not be read within the supported document limits.',422));return;}
      resolve(parsed.data);
    };
    const timeout=setTimeout(()=>finish(new OperationError('OFE_DOCUMENT_TIMEOUT','Document parsing exceeded 30 seconds. Upload a smaller text-only document.',413)),30_000);
    worker.once('message',(message:unknown)=>finish(undefined,message));
    worker.once('error',()=>finish(new OperationError('OFE_DOCUMENT_PARSE','Document parsing failed. Check the file format and upload a smaller, unencrypted document.',422)));
    worker.once('exit',(code)=>{if(!finished)finish(new OperationError('OFE_DOCUMENT_PARSE',`The bounded document worker exited (${code}). Use a smaller, unencrypted document.`,422));});
  });
}
