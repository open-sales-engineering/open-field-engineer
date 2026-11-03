import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,engagementSchema} from '@ofe/contracts';
import {demoInputSchema,demoSchema,normalizeCustomerName,type DemoInput} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

const columns=`d.*,a.body->>'name' AS customer_name,e.body->>'title' AS call_title,e.body->>'date' AS call_date,COALESCE(e.body->>'status','completed') AS call_status`;
const joins='JOIN accounts a ON a.workspace_id=d.workspace_id AND a.id=d.account_id JOIN entries e ON e.workspace_id=d.workspace_id AND e.id=d.call_id';
function record(row:Record<string,unknown>){
  return demoSchema.parse({
    id:row.id,accountId:row.account_id,callId:row.call_id,name:row.name,environment:row.environment,status:row.status,url:row.url,notes:row.notes,
    customerName:row.customer_name,callTitle:row.call_title,callDate:row.call_date,callStatus:row.call_status,version:row.version,
    createdAt:z.coerce.date().parse(row.created_at).toISOString(),updatedAt:z.coerce.date().parse(row.updated_at).toISOString(),
  });
}
export class DemoService{
  constructor(readonly repository:WorkspaceRepository){}
  async list(input:unknown){
    const filter=z.object({accountId:z.uuid().optional(),callId:z.uuid().optional(),q:z.string().trim().max(200).default(''),status:z.enum(['draft','ready','archived']).optional(),page:z.coerce.number().int().min(1).max(100000).default(1)}).strict().parse(input);
    return this.repository.transaction(async client=>{
      await client.query('SELECT id FROM workspaces WHERE id=$1 FOR SHARE',[this.repository.principal.workspaceId]);
      if(filter.accountId&&!await this.account(client,filter.accountId))throw new OperationError('OFE_NOT_FOUND','Demo customer not found in this workspace.',404);
      if(filter.callId){
        const call=await client.query("SELECT account_id FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='engagement'",[this.repository.principal.workspaceId,filter.callId]);
        if(!call.rowCount||filter.accountId&&call.rows[0]?.account_id!==filter.accountId)throw new OperationError('OFE_DEMO_CALL_SCOPE','The selected call is unavailable for this customer.',409);
      }
      const where=`d.workspace_id=$1 AND ($2::uuid IS NULL OR d.account_id=$2) AND ($3::uuid IS NULL OR d.call_id=$3) AND ($4::text IS NULL OR d.status=$4) AND ($5='' OR strpos(lower(d.name||' '||d.environment||' '||d.notes||' '||(a.body->>'name')||' '||(e.body->>'title')),lower($5))>0)`;
      const values=[this.repository.principal.workspaceId,filter.accountId??null,filter.callId??null,filter.status??null,filter.q];
      const count=await client.query(`SELECT count(*)::integer AS total FROM demo_records d ${joins} WHERE ${where}`,values);
      const rows=await client.query(`SELECT ${columns} FROM demo_records d ${joins} WHERE ${where} ORDER BY d.updated_at DESC,d.id LIMIT 50 OFFSET $6`,[...values,(filter.page-1)*50]);
      return{records:rows.rows.map(record),total:z.number().int().parse(count.rows[0]?.total),page:filter.page,pageSize:50 as const};
    });
  }
  private async account(client:PoolClient,id:string){
    const rows=await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,id]);
    return rows.rowCount?accountSchema.parse(rows.rows[0]?.body):undefined;
  }
  private async customer(client:PoolClient,input:DemoInput['customer']){
    if(input.type==='existing'){
      const customer=await this.account(client,input.id);
      if(!customer)throw new OperationError('OFE_DEMO_CUSTOMER_SCOPE','Choose an existing customer in this workspace.',409);
      return{customer,created:false};
    }
    const rows=await client.query('SELECT body FROM accounts WHERE workspace_id=$1',[this.repository.principal.workspaceId]);
    const matches=rows.rows.map(row=>accountSchema.parse(row.body)).filter(row=>normalizeCustomerName(row.name)===normalizeCustomerName(input.name));
    if(matches.length>1)throw new OperationError('OFE_DEMO_CUSTOMER_SELECTION','More than one customer has this name. Select the existing customer explicitly.',409);
    if(matches[0])return{customer:matches[0],created:false};
    const now=new Date().toISOString();
    const customer=accountSchema.parse({id:randomUUID(),name:input.name.replace(/\s+/g,' ').trim(),status:'draft',industry:'',website:'',notes:'',createdAt:now,updatedAt:now});
    await client.query('INSERT INTO accounts(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4)',[this.repository.principal.workspaceId,customer.id,customer,this.repository.principal.user.id]);
    return{customer,created:true};
  }
  private async call(client:PoolClient,accountId:string,input:DemoInput){
    const rows=await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND account_id=$2 AND kind='engagement' ORDER BY updated_at DESC,id",[this.repository.principal.workspaceId,accountId]);
    const calls=rows.rows.map(row=>engagementSchema.parse(row.body));
    if(input.callId){
      const call=calls.find(row=>row.id===input.callId);
      if(!call)throw new OperationError('OFE_DEMO_CALL_SCOPE','Choose a call belonging to this customer. No draft customer or call was saved.',409);
      return{call,created:false};
    }
    if(calls.length>1)throw new OperationError('OFE_DEMO_CALL_SELECTION','This customer has multiple calls. Choose one explicitly; no additional call was created.',409);
    if(calls[0])return{call:calls[0],created:false};
    const now=new Date().toISOString();
    const call=engagementSchema.parse({id:randomUUID(),accountId,title:`${input.name.slice(0,170)} / demo call`,kind:'demo',status:'draft',date:'',notes:'',createdAt:now,updatedAt:now});
    await client.query("INSERT INTO entries(workspace_id,id,kind,account_id,body,created_by) VALUES($1,$2,'engagement',$3,$4,$5)",[this.repository.principal.workspaceId,call.id,accountId,call,this.repository.principal.user.id]);
    return{call,created:true};
  }
  async save(input:unknown,mode:'create'|'update'){
    const data=demoInputSchema.parse(input);
    return this.repository.transaction(async client=>{
      requireWrite(this.repository.principal);
      const previous=await client.query('SELECT version,create_input FROM demo_records WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,data.id]);
      if(mode==='create'){
        if(data.expectedVersion!==0)throw new OperationError('OFE_DEMO_STALE','A new demo must start at version zero.',409);
        if(previous.rowCount){
          if(!isDeepStrictEqual(previous.rows[0]?.create_input,JSON.parse(JSON.stringify(data))))throw new OperationError('OFE_DEMO_CONFLICT','This demo identifier is already in use for another create request.',409);
          const current=await client.query(`SELECT ${columns} FROM demo_records d ${joins} WHERE d.workspace_id=$1 AND d.id=$2`,[this.repository.principal.workspaceId,data.id]);
          return{demo:record(current.rows[0]),created:{customer:false,call:false}};
        }
      }else if(!previous.rowCount||previous.rows[0]?.version!==data.expectedVersion)throw new OperationError('OFE_DEMO_STALE','The demo changed or was removed. Reload it before saving.',409);
      const customer=await this.customer(client,data.customer);
      const call=await this.call(client,customer.customer.id,data);
      if(mode==='create')await client.query(`
        INSERT INTO demo_records(workspace_id,id,account_id,call_id,name,environment,status,url,notes,create_input,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      `,[this.repository.principal.workspaceId,data.id,customer.customer.id,call.call.id,data.name,data.environment,data.status,data.url,data.notes,data,this.repository.principal.user.id]);
      else await client.query('UPDATE demo_records SET account_id=$3,call_id=$4,name=$5,environment=$6,status=$7,url=$8,notes=$9,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,data.id,customer.customer.id,call.call.id,data.name,data.environment,data.status,data.url,data.notes]);
      await client.query('INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,$3,$4)',[this.repository.principal.workspaceId,this.repository.principal.user.id,mode==='create'?'demo.created':'demo.updated',data.id]);
      const current=await client.query(`SELECT ${columns} FROM demo_records d ${joins} WHERE d.workspace_id=$1 AND d.id=$2`,[this.repository.principal.workspaceId,data.id]);
      return{demo:record(current.rows[0]),created:{customer:customer.created,call:call.created}};
    },true);
  }
  async remove(id:string,version:number){
    await this.repository.transaction(async client=>{
      requireWrite(this.repository.principal);
      const result=await client.query('DELETE FROM demo_records WHERE workspace_id=$1 AND id=$2 AND version=$3',[this.repository.principal.workspaceId,id,version]);
      if(!result.rowCount)throw new OperationError('OFE_DEMO_STALE','The demo changed or was removed. Reload it before deleting.',409);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,'demo.deleted',$3)",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
    },true);
  }
}
