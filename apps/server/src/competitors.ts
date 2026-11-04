import {createHash} from 'node:crypto';
import {z} from 'zod';
import {accountSchema} from '@ofe/contracts';
import {catalogFields} from '@ofe/contracts/domain';
import type {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export function matchCompetitors(content:string,catalog:{id:string;data:unknown;version:number}[]){
  const matches:{id:string;name:string;category:string;quote:string;version:number}[]=[];
  for(const record of catalog){
    const competitor=catalogFields.competitor.parse(record.data);
    for(const alias of[competitor.name,...competitor.aliases??[]].toSorted((a,b)=>b.length-a.length)){
      const expression=new RegExp(`(?<![\\p{L}\\p{N}])${escape(alias)}(?![\\p{L}\\p{N}])`,alias.length<=2?'u':'iu');
      const match=expression.exec(content);if(!match)continue;
      matches.push({id:record.id,name:competitor.name,category:competitor.category||'General',quote:content.slice(Math.max(0,match.index-80),Math.min(content.length,match.index+alias.length+120)),version:record.version});break;
    }
  }
  return matches;
}
export class CompetitorService{
  constructor(readonly repository:WorkspaceRepository){}
  async detect(accountId:string){
    return this.repository.transaction(async client=>{
      const row=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,accountId])).rows[0];
      if(!row)throw new OperationError('OFE_NOT_FOUND','The competitor-discovery customer is unavailable.',404);
      const account=accountSchema.parse(row.body);
      const catalog=(await client.query("SELECT id,body AS data,version FROM workspace_catalog WHERE workspace_id=$1 AND kind='competitor'",[this.repository.principal.workspaceId])).rows.map(row=>z.object({id:z.uuid(),data:z.unknown(),version:z.number().int().positive()}).parse(row));
      const transcripts=(await client.query('SELECT id,left(content,40000) AS content FROM call_transcripts WHERE workspace_id=$1 AND account_id=$2 ORDER BY created_at DESC LIMIT 10',[this.repository.principal.workspaceId,accountId])).rows.map(row=>z.object({id:z.uuid(),content:z.string()}).parse(row));
      const sources=[{id:accountId,kind:'account-note',content:account.notes},...transcripts.map(source=>({...source,kind:'transcript'}))];
      return{accountUpdatedAt:account.updatedAt,sourceHash:hash({account:row.body,catalog,sources}),matches:sources.flatMap(source=>matchCompetitors(source.content,catalog).map(match=>({...match,sourceId:source.id,sourceType:source.kind}))),coverage:'Exact bounded name/alias matching only: saved account notes and the first 40,000 characters of ten recent transcripts. Multiple identities/aliases remain explicit review choices; no fuzzy competitor identity is guessed.'};
    });
  }
  async apply(accountId:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({sourceHash:z.string().regex(/^[a-f0-9]{64}$/),competitorIds:z.array(z.uuid()).min(1).max(100)}).strict().parse(input);
    const observed=await this.detect(accountId);
    if(observed.sourceHash!==data.sourceHash||data.competitorIds.some(id=>!observed.matches.some(match=>match.id===id)))throw new OperationError('OFE_COMPETITOR_STALE','The source/catalog changed or a selected competitor was not observed. Detect current evidence again.',409);
    await this.repository.transaction(async client=>{
      const row=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,accountId])).rows[0];
      if(!row)throw new OperationError('OFE_NOT_FOUND','The customer was removed.',404);
      const account=accountSchema.parse(row.body);
      if(account.updatedAt!==observed.accountUpdatedAt)throw new OperationError('OFE_COMPETITOR_STALE','The customer changed before competitor review was applied.',409);
      const responses={...account.competitorResponses};
      for(const id of data.competitorIds){
        const match=observed.matches.find(match=>match.id===id)!;
        const record=await client.query("SELECT version FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 AND kind='competitor' FOR SHARE",[this.repository.principal.workspaceId,id]);
        if(record.rows[0]?.version!==match.version)throw new OperationError('OFE_COMPETITOR_STALE','A competitor catalog record changed before application.',409);
        let proved=false;
        for(const evidence of observed.matches.filter(match=>match.id===id)){
          if(evidence.sourceType==='account-note'&&account.notes.includes(evidence.quote)){proved=true;break;}
          if(evidence.sourceType==='transcript'){
            const source=await client.query('SELECT content FROM call_transcripts WHERE workspace_id=$1 AND account_id=$2 AND id=$3 FOR SHARE',[this.repository.principal.workspaceId,accountId,evidence.sourceId]);
            if(source.rowCount&&z.string().parse(source.rows[0]?.content).includes(evidence.quote)){proved=true;break;}
          }
        }
        if(!proved)throw new OperationError('OFE_COMPETITOR_STALE','The quoted competitor source was removed or changed before review.',409);
        const current=responses[match.category];
        responses[match.category]={status:'selected',competitorIds:[...new Set([...(current?.status==='selected'?current.competitorIds:[]),id])]};
      }
      await client.query('UPDATE accounts SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,accountId,{...account,competitorIds:[...new Set([...account.competitorIds??[],...data.competitorIds])],competitorResponses:responses,updatedAt:new Date().toISOString()}]);
    },true);
  }
}
