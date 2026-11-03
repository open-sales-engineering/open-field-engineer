import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {XMLParser,XMLValidator} from 'fast-xml-parser';
import {releaseSourceInputSchema,releaseSourceSchema,releaseSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

const text=(value:unknown):string=>{
  if(typeof value==='string')return value;if(typeof value==='number')return String(value);
  if(value&&typeof value==='object'&&Object.hasOwn(value,'#text')){const entry=Reflect.get(value,'#text');if(typeof entry==='string')return entry;}
  return'';
};
const array=(value:unknown):unknown[]=>value===undefined?[]:Array.isArray(value)?value:[value];
function stage(value:string):z.infer<typeof releaseSchema>['stage']{
  const lower=value.toLowerCase();
  if(/\b(paused|on hold)\b/.test(lower))return'paused';
  if(/\b(deprecat|sunset|retir|end.of.life)/.test(lower))return'deprecation';
  if(/\bprivate preview\b/.test(lower))return'private-preview';
  if(/\b(preview|beta|early access)\b/.test(lower))return'public-preview';
  return'ga';
}
function validateFeedUrl(url:string,allowLoopback:boolean){
  const parsed=new URL(url);
  const loopback=['127.0.0.1','localhost','[::1]'].includes(parsed.hostname);
  if(parsed.username||parsed.password||parsed.hash||(loopback&&!allowLoopback)||(parsed.protocol!=='https:'&&!(allowLoopback&&parsed.protocol==='http:'&&loopback)))throw new OperationError('OFE_FEED_URL','Release feeds require HTTPS without embedded credentials or fragments; only a platform administrator may configure server-local feeds.');
}
async function feedBody(url:string,allowLoopback:boolean){
  validateFeedUrl(url,allowLoopback);
  let response:Response;
  try{response=await fetch(url,{headers:{Accept:'application/feed+json, application/json, application/rss+xml, application/atom+xml'},redirect:'error',signal:AbortSignal.timeout(30_000)});}
  catch(error){if(error instanceof TypeError)throw new OperationError('OFE_FEED_NETWORK','The release feed could not be reached or redirected. Check its URL, TLS and server network access.',502);throw error;}
  if(!response.ok){await response.body?.cancel();throw new OperationError('OFE_FEED_HTTP',`The release feed returned HTTP ${response.status}.`,502);}
  const reader=response.body?.getReader();if(!reader)throw new OperationError('OFE_FEED_BODY','The feed returned no body.',502);
  const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>2_000_000){await reader.cancel();throw new OperationError('OFE_FEED_SIZE','The feed exceeds 2 MB. Use a narrower feed.',413);}chunks.push(next.value);}}finally{reader.releaseLock();}
  return Buffer.concat(chunks).toString('utf8');
}
export class ReleaseService{
  constructor(private readonly repository:WorkspaceRepository){}
  async list(){
    return this.repository.transaction(async(client)=>{
      const sources=(await client.query('SELECT * FROM release_sources WHERE workspace_id=$1 ORDER BY name,id',[this.repository.principal.workspaceId])).rows.map((row)=>releaseSourceSchema.parse({id:row.id,name:row.name,url:row.url,format:row.format,enabled:row.is_enabled}));
      const rows=(await client.query('SELECT * FROM product_releases WHERE workspace_id=$1 ORDER BY first_seen DESC,id LIMIT 2000',[this.repository.principal.workspaceId])).rows;
      return{sources,releases:rows.map((row)=>releaseSchema.parse({id:row.id,sourceId:row.source_id,...row.body,...row.metadata,firstSeen:new Date(row.first_seen).toISOString()}))};
    });
  }
  async saveSource(input:unknown){
    requireWrite(this.repository.principal);const data=releaseSourceInputSchema.parse(input);
    validateFeedUrl(data.url,this.repository.principal.user.isPlatformAdmin);
    await this.repository.transaction(async(client)=>{await client.query(`
      INSERT INTO release_sources(workspace_id,id,name,url,format,is_enabled,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(workspace_id,id) DO UPDATE SET name=excluded.name,url=excluded.url,format=excluded.format,is_enabled=excluded.is_enabled,updated_at=now()
    `,[this.repository.principal.workspaceId,data.id??randomUUID(),data.name,data.url,data.format,data.enabled,this.repository.principal.user.id]);},true);
    return this.list();
  }
  async refresh(id:string){
    requireWrite(this.repository.principal);
    const source=(await this.list()).sources.find((row)=>row.id===id);
    if(!source||!source.enabled)throw new OperationError('OFE_FEED_DISABLED','Release source not found or disabled.',404);
    const body=await feedBody(source.url,this.repository.config.NODE_ENV==='test'||this.repository.principal.user.isPlatformAdmin);
    let items:{ref:string;title:string;url:string;summary:string;publishedAt?:string}[]=[];
    if(source.format==='json-feed'){
      let raw:unknown;try{raw=JSON.parse(body);}catch{throw new OperationError('OFE_FEED_FORMAT','The JSON feed is malformed.',502);}
      const feed=z.object({items:z.array(z.object({id:z.string(),url:z.url().optional(),external_url:z.url().optional(),title:z.string(),content_text:z.string().optional(),summary:z.string().optional(),date_published:z.string().optional()})).max(1000)}).parse(raw);
      items=feed.items.map((row)=>({ref:row.id,title:row.title,url:row.url??row.external_url??source.url,summary:(row.summary??row.content_text??'').slice(0,2000),publishedAt:row.date_published}));
    }else{
      if(XMLValidator.validate(body)!==true)throw new OperationError('OFE_FEED_FORMAT','The RSS/Atom document is malformed.',502);
      const parsed:unknown=new XMLParser({ignoreAttributes:false,processEntities:false,removeNSPrefix:true}).parse(body);
      const root=z.record(z.string(),z.unknown()).parse(parsed);
      const channel=root.rss&&typeof root.rss==='object'?z.record(z.string(),z.unknown()).parse(z.record(z.string(),z.unknown()).parse(root.rss).channel):undefined;
      const feed=root.feed&&typeof root.feed==='object'?z.record(z.string(),z.unknown()).parse(root.feed):undefined;
      const rows=array(channel?.item??feed?.entry);
      if(rows.length>1000)throw new OperationError('OFE_FEED_SIZE','The feed has more than 1000 entries. Narrow its retention window.',413);
      items=rows.map((raw)=>{
        const row=z.record(z.string(),z.unknown()).parse(raw);
        const link=typeof row.link==='string'?row.link:array(row.link).map((value)=>z.record(z.string(),z.unknown()).safeParse(value)).find((value)=>value.success&&(!value.data['@_rel']||value.data['@_rel']==='alternate'));
        const url=typeof link==='string'?link:link?.success?text(link.data['@_href']):source.url;
        const ref=text(row.guid)||text(row.id)||url||text(row.title);
        const published=text(row.pubDate)||text(row.published)||text(row.updated);
        return{ref,title:text(row.title),url:url||source.url,summary:(text(row.description)||text(row.summary)||text(row.content)).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,2000),publishedAt:published&&!Number.isNaN(Date.parse(published))?new Date(published).toISOString():undefined};
      });
    }
    if(items.some((item)=>!item.ref||!item.title||!/^https?:\/\//i.test(item.url)))throw new OperationError('OFE_FEED_ENTRY','A release entry has no stable identity, title or HTTP link.',502);
    await this.repository.transaction(async(client)=>{
      for(const item of items){
        const ref=createHash('sha256').update(item.ref).digest('hex');
        await client.query(`
          INSERT INTO product_releases(workspace_id,id,source_id,source_ref,body) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(workspace_id,source_id,source_ref) DO UPDATE SET body=excluded.body,updated_at=now()
        `,[this.repository.principal.workspaceId,randomUUID(),id,ref,{title:item.title,url:item.url,summary:item.summary,publishedAt:item.publishedAt,stage:stage(`${item.title} ${item.summary}`)}]);
      }
    },true);
    return this.list();
  }
  async metadata(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({favorite:z.boolean(),owner:z.string().max(200),contactUrl:z.union([z.literal(''),z.url()]),notes:z.string().max(4000)}).strict().parse(input);
    await this.repository.transaction(async(client)=>{
      const result=await client.query('UPDATE product_releases SET metadata=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,id,data]);
      if(!result.rowCount)throw new OperationError('OFE_NOT_FOUND','Release not found.',404);
    },true);
    return this.list();
  }
}
