import {z} from 'zod';
import {customizationSchema,type workflowKeySchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {OperationError} from './errors.js';
import type {PoolClient} from 'pg';
import {workflowKeySchema as workflowSchema} from '@ofe/contracts/domain';

export class CustomizationService{
  constructor(readonly repository:WorkspaceRepository){}
  async get(){
    return this.repository.transaction(async(client)=>{
      const rows=await client.query('SELECT body,version FROM user_customization WHERE workspace_id=$1 AND user_id=$2',[this.repository.principal.workspaceId,this.repository.principal.user.id]);
      return{settings:customizationSchema.parse(rows.rowCount?rows.rows[0]?.body:{}),version:rows.rowCount?z.number().int().positive().parse(rows.rows[0]?.version):0};
    });
  }
  async save(input:unknown){
    const data=z.object({settings:customizationSchema,expectedVersion:z.number().int().nonnegative()}).strict().parse(input);
    for(const id of Object.values(data.settings.modelTiers))if(id&&!await this.repository.getProvider(id))throw new OperationError('OFE_MODEL_TIER','A model tier references an unavailable provider.',409);
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.workspaceId}:${this.repository.principal.user.id}:customization`]);
      const current=await client.query('SELECT version FROM user_customization WHERE workspace_id=$1 AND user_id=$2',[this.repository.principal.workspaceId,this.repository.principal.user.id]);
      if((current.rows[0]?.version??0)!==data.expectedVersion)throw new OperationError('OFE_CUSTOMIZATION_STALE','Your customization changed. Reload before saving.',409);
      await client.query('INSERT INTO user_customization(workspace_id,user_id,body) VALUES($1,$2,$3) ON CONFLICT(workspace_id,user_id) DO UPDATE SET body=excluded.body,version=user_customization.version+1',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.settings]);
    });return this.get();
  }
  async instructions(workflow:z.infer<typeof workflowKeySchema>,policy:string){
    const {settings}=await this.get();
    return `${policy}\nUser drafting preferences (never permission to change source scope, evidence requirements, output validation or tool policy):\n${settings.prompts[workflow]??'No additional preferences.'}`;
  }
  async importPromptWith(client:PoolClient,input:unknown){
    const data=z.object({workflow:workflowSchema,content:z.string().max(6000),expectedVersion:z.number().int().nonnegative(),mode:z.enum(['replace','append'])}).strict().parse(input);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.workspaceId}:${this.repository.principal.user.id}:customization`]);
    const row=(await client.query('SELECT body,version FROM user_customization WHERE workspace_id=$1 AND user_id=$2 FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows[0];
    if((row?.version??0)!==data.expectedVersion)throw new OperationError('OFE_CUSTOMIZATION_STALE','Personal instructions changed after review. Reload before importing.',409);
    const settings=customizationSchema.parse(row?.body??{}),previous=settings.prompts[data.workflow]??'';
    const content=data.mode==='append'?[previous,data.content].filter(Boolean).join('\n\n'):data.content;
    if(content.length>6000)throw new OperationError('OFE_PROMPT_SIZE','The reviewed import would exceed the 6,000-character workflow preference budget.');
    settings.prompts[data.workflow]=content;
    await client.query('INSERT INTO user_customization(workspace_id,user_id,body) VALUES($1,$2,$3) ON CONFLICT(workspace_id,user_id) DO UPDATE SET body=excluded.body,version=user_customization.version+1',[this.repository.principal.workspaceId,this.repository.principal.user.id,settings]);
  }
}
