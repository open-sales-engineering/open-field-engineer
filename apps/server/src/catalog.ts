import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {catalogFields,catalogMutationSchema,catalogRecordSchema,fiscalYearSchema} from '@ofe/contracts/domain';
import {accountSchema,type CatalogRecord} from '@ofe/contracts';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

export class CatalogService{
  constructor(private readonly repository:WorkspaceRepository){}
  async list():Promise<CatalogRecord[]>{
    return this.repository.transaction(async(client)=>(await client.query('SELECT id,kind,body AS data,version FROM workspace_catalog WHERE workspace_id=$1 ORDER BY created_at,id',[this.repository.principal.workspaceId])).rows.map((row)=>catalogRecordSchema.parse(row)));
  }
  private async put(client:PoolClient,id:string,kind:CatalogRecord['kind'],data:Record<string,unknown>,version?:number){
    const previous=await client.query('SELECT kind,version FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,id]);
    if(previous.rowCount&&(previous.rows[0]?.kind!==kind||version===undefined||previous.rows[0]?.version!==version))throw new OperationError('OFE_CATALOG_CONFLICT','This catalog record changed. Reload before saving.',409);
    await client.query(`
      INSERT INTO workspace_catalog(workspace_id,id,kind,body,created_by) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(workspace_id,id) DO UPDATE SET body=excluded.body,version=workspace_catalog.version+1,updated_at=now()
    `,[this.repository.principal.workspaceId,id,kind,data,this.repository.principal.user.id]);
  }
  async save(input:unknown){
    requireWrite(this.repository.principal);
    const parsed=catalogMutationSchema.parse(input);
    if(parsed.kind==='period')throw new OperationError('OFE_PERIOD_ACTION','Use the fiscal-year action to create a complete year and its periods.');
    const data=catalogFields[parsed.kind].parse(parsed.data);
    await this.repository.transaction((client)=>this.put(client,parsed.id??randomUUID(),parsed.kind,data,parsed.expectedVersion),true);
    return this.list();
  }
  async createYear(input:unknown){
    requireWrite(this.repository.principal);
    const parsed=fiscalYearSchema.parse(input);
    const start=new Date(`${parsed.start}T00:00:00Z`);
    const atMonth=(month:number)=>{const date=new Date(start);date.setUTCMonth(start.getUTCMonth()+month);return date;};
    const date=(value:Date)=>value.toISOString().slice(0,10);
    const lastDay=(value:Date)=>{const result=new Date(value);result.setUTCDate(result.getUTCDate()-1);return date(result);};
    const end=lastDay(atMonth(12));
    if(start.getUTCDate()!==1)throw new OperationError('OFE_FISCAL_START','Fiscal years must begin on the first day of a month.');
    await this.repository.transaction(async(client)=>{
      const overlap=await client.query("SELECT id FROM workspace_catalog WHERE workspace_id=$1 AND kind='period' AND body->>'type'='year' AND body->>'start'<=$2 AND body->>'end'>=$3",[this.repository.principal.workspaceId,end,parsed.start]);
      if(overlap.rowCount)throw new OperationError('OFE_PERIOD_OVERLAP','A fiscal year already covers part of this date range.',409);
      const yearId=randomUUID();await this.put(client,yearId,'period',{label:parsed.label,type:'year',start:parsed.start,end});
      const halves:string[]=[];
      for(let half=0;half<2;half++){
        const halfId=randomUUID();halves.push(halfId);
        await this.put(client,halfId,'period',{label:`${parsed.label} H${half+1}`,type:'half',start:date(atMonth(half*6)),end:lastDay(atMonth((half+1)*6)),parentId:yearId});
        for(let quarter=0;quarter<2;quarter++){
          const index=half*2+quarter;
          await this.put(client,randomUUID(),'period',{label:`${parsed.label} Q${index+1}`,type:'quarter',start:date(atMonth(index*3)),end:lastDay(atMonth((index+1)*3)),parentId:halfId});
        }
      }
      if(parsed.carryForward){
        const rows=await client.query('SELECT id,body FROM accounts WHERE workspace_id=$1 FOR UPDATE',[this.repository.principal.workspaceId]);
        const today=new Date().toISOString().slice(0,10);
        const currentHalf=today>=date(atMonth(6))&&today<=end?halves[1]:halves[0];
        if(!currentHalf)throw new OperationError('OFE_PERIOD','Fiscal half creation failed.',500);
        for(const row of rows.rows){
          const account=accountSchema.parse(row.body);
          if(account.status==='won'||account.status==='lost')continue;
          const updated={...account,periodIds:[...new Set([...(account.periodIds??[]),currentHalf])],updatedAt:new Date().toISOString()};
          await client.query('UPDATE accounts SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,account.id,updated]);
        }
      }
    },true);
    return this.list();
  }
  async remove(id:string,version:number){
    requireWrite(this.repository.principal);
    await this.repository.transaction(async(client)=>{
      const result=await client.query('SELECT kind,version FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,id]);
      if(!result.rowCount)throw new OperationError('OFE_NOT_FOUND','Catalog record not found.',404);
      if(result.rows[0]?.version!==version)throw new OperationError('OFE_CATALOG_CONFLICT','The catalog record changed.',409);
      if(result.rows[0]?.kind==='period')throw new OperationError('OFE_PERIOD_HISTORY','Fiscal periods retain account history and cannot be deleted through this action.',409);
      const accounts=await client.query('SELECT body FROM accounts WHERE workspace_id=$1',[this.repository.principal.workspaceId]);
      if(accounts.rows.some((row)=>JSON.stringify(row.body).includes(id)))throw new OperationError('OFE_CATALOG_IN_USE','This catalog item is referenced by an account. Remove those references first.',409);
      await client.query('DELETE FROM workspace_catalog WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,z.uuid().parse(id)]);
    },true);
    return this.list();
  }
}
