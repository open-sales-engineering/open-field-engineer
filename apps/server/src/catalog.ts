import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {catalogFields,catalogMutationSchema,catalogRecordSchema,fiscalYearSchema} from '@ofe/contracts/domain';
import {accountSchema,type CatalogRecord} from '@ofe/contracts';
import type {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

export function fiscalYearRecords(label:string,startDate:string){
  const start=new Date(`${startDate}T00:00:00Z`);
  if(start.getUTCDate()!==1)throw new OperationError('OFE_FISCAL_START','Fiscal years must begin on the first day of a month.');
  const atMonth=(month:number)=>{const date=new Date(start);date.setUTCMonth(start.getUTCMonth()+month);return date;};
  const date=(value:Date)=>value.toISOString().slice(0,10);
  const lastDay=(value:Date)=>{const result=new Date(value);result.setUTCDate(result.getUTCDate()-1);return date(result);};
  const yearId=randomUUID();
  const records:{id:string;data:z.infer<typeof catalogFields.period>}[]=[{id:yearId,data:{label,type:'year',start:startDate,end:lastDay(atMonth(12))}}];
  for(let half=0;half<2;half++){
    const halfId=randomUUID();records.push({id:halfId,data:{label:`${label} H${half+1}`,type:'half',start:date(atMonth(half*6)),end:lastDay(atMonth((half+1)*6)),parentId:yearId}});
    for(let quarter=0;quarter<2;quarter++){
      const index=half*2+quarter;records.push({id:randomUUID(),data:{label:`${label} Q${index+1}`,type:'quarter',start:date(atMonth(index*3)),end:lastDay(atMonth((index+1)*3)),parentId:halfId}});
    }
  }
  return records;
}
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
    await this.repository.transaction(async client=>{
      const id=parsed.id??randomUUID();await this.put(client,id,parsed.kind,data,parsed.expectedVersion);
      if(parsed.kind==='status'){
        const status=catalogFields.status.parse(data);
        await client.query("UPDATE accounts SET body=body||$3::jsonb,updated_at=now() WHERE workspace_id=$1 AND body->>'customStatusId'=$2",[this.repository.principal.workspaceId,id,JSON.stringify({status:status.semanticStatus,updatedAt:new Date().toISOString()})]);
      }
    },true);
    return this.list();
  }
  async createYear(input:unknown){
    requireWrite(this.repository.principal);
    const parsed=fiscalYearSchema.parse(input);
    const records=fiscalYearRecords(parsed.label,parsed.start);
    const end=records[0]!.data.end;
    await this.repository.transaction(async(client)=>{
      const overlap=await client.query("SELECT id FROM workspace_catalog WHERE workspace_id=$1 AND kind='period' AND body->>'type'='year' AND body->>'start'<=$2 AND body->>'end'>=$3",[this.repository.principal.workspaceId,end,parsed.start]);
      if(overlap.rowCount)throw new OperationError('OFE_PERIOD_OVERLAP','A fiscal year already covers part of this date range.',409);
      for(const record of records)await this.put(client,record.id,'period',record.data);
      if(parsed.carryForward){
        const rows=await client.query('SELECT id,body FROM accounts WHERE workspace_id=$1 FOR UPDATE',[this.repository.principal.workspaceId]);
        const today=new Date().toISOString().slice(0,10);
        const halves=records.filter(row=>row.data.type==='half');
        const currentHalf=halves.find(row=>row.data.start<=today&&row.data.end>=today)?.id??halves[0]?.id;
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
  async rollover(today=new Date().toISOString().slice(0,10)){
    requireWrite(this.repository.principal);z.iso.date().parse(today);
    await this.repository.transaction(async client=>{
      await client.query('SELECT id FROM workspaces WHERE id=$1 FOR UPDATE',[this.repository.principal.workspaceId]);
      const rows=await client.query("SELECT id,body FROM workspace_catalog WHERE workspace_id=$1 AND kind='period' ORDER BY body->>'start'",[this.repository.principal.workspaceId]);
      const periods=rows.rows.map(row=>({id:z.uuid().parse(row.id),data:catalogFields.period.parse(row.body)}));
      const years=periods.filter(row=>row.data.type==='year');if(!years.length)return;
      let changed=false;
      if(!years.some(row=>row.data.start<=today&&row.data.end>=today)){
        const latest=years.at(-1)!;
        if(today<latest.data.start)return;
        const month=latest.data.start.slice(5,7);const year=Number(today.slice(0,4))-(today.slice(5,10)<`${month}-01`?1:0);
        const start=`${year}-${month}-01`;const label=`FY ${year}`;
        for(const row of fiscalYearRecords(label,start)){await this.put(client,row.id,'period',row.data);periods.push({id:row.id,data:catalogFields.period.parse(row.data)});}
        changed=true;
      }
      const half=periods.find(row=>row.data.type==='half'&&row.data.start<=today&&row.data.end>=today);
      if(half){
        const accounts=await client.query('SELECT id,body FROM accounts WHERE workspace_id=$1 FOR UPDATE',[this.repository.principal.workspaceId]);
        for(const row of accounts.rows){
          const account=accountSchema.parse(row.body);if(['won','lost'].includes(account.status??'draft')||account.periodIds?.includes(half.id))continue;
          await client.query('UPDATE accounts SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,account.id,{...account,periodIds:[...account.periodIds??[],half.id],updatedAt:new Date().toISOString()}]);changed=true;
        }
      }
      if(changed)await client.query('UPDATE workspaces SET revision=revision+1,updated_at=now() WHERE id=$1',[this.repository.principal.workspaceId]);
    });
  }
  async assignActivityWith(client:PoolClient,accountId:string,date:string){
    const periods=await client.query("SELECT id FROM workspace_catalog WHERE workspace_id=$1 AND kind='period' AND body->>'start'<=$2 AND body->>'end'>=$2",[this.repository.principal.workspaceId,date]);
    if(!periods.rowCount)return;
    const current=await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,accountId]);
    if(!current.rowCount)throw new OperationError('OFE_NOT_FOUND','The activity customer is unavailable.',404);
    const account=accountSchema.parse(current.rows[0]?.body);
    await client.query('UPDATE accounts SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,accountId,{...account,periodIds:[...new Set([...account.periodIds??[],...periods.rows.map(row=>z.uuid().parse(row.id))])],updatedAt:new Date().toISOString()}]);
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
