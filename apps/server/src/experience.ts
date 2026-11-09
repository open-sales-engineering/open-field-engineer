import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {uiPreferencesSchema,notificationInputSchema,notificationSchema,isViewEnabled,type FeatureDefinition} from '@ofe/contracts/domain';
import type {WorkspaceRepository} from './repository.js';
import {OperationError} from './errors.js';
import type {PoolClient} from 'pg';

export class ExperienceService{
  constructor(readonly repository:WorkspaceRepository){}
  async requireFeature(id:FeatureDefinition['id']){
    if(!isViewEnabled(id,(await this.get()).settings))throw new OperationError('OFE_FEATURE_DISABLED','Enable this feature explicitly in personal settings before using it.',403);
  }
  async get(){
    return this.repository.transaction(async client=>{
      const row=(await client.query('SELECT body,version FROM user_experiences WHERE workspace_id=$1 AND user_id=$2',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows[0];
      return{settings:uiPreferencesSchema.parse(row?.body??{}),version:z.number().int().nonnegative().parse(row?.version??0)};
    });
  }
  async save(input:unknown){
    const data=z.object({settings:z.record(z.string(),z.unknown()),expectedVersion:z.number().int().nonnegative()}).strict().parse(input);
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.workspaceId}:${this.repository.principal.user.id}:experience`]);
      const row=(await client.query('SELECT body,version FROM user_experiences WHERE workspace_id=$1 AND user_id=$2',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows[0];
      if((row?.version??0)!==data.expectedVersion)throw new OperationError('OFE_PREFERENCES_STALE','Your preferences changed in another client. Reload before saving.',409);
      const settings=uiPreferencesSchema.parse({...uiPreferencesSchema.parse(row?.body??{}),...data.settings});
      await client.query('INSERT INTO user_experiences(workspace_id,user_id,body) VALUES($1,$2,$3) ON CONFLICT(workspace_id,user_id) DO UPDATE SET body=excluded.body,version=user_experiences.version+1',[this.repository.principal.workspaceId,this.repository.principal.user.id,settings]);
    });
    return this.get();
  }
}
export class NotificationService{
  constructor(readonly repository:WorkspaceRepository){}
  async add(input:unknown){
    await this.repository.transaction(client=>this.addWith(client,input));
    return this.list();
  }
  async addWith(client:PoolClient,input:unknown){
    const data=notificationInputSchema.parse(input);const fingerprint=createHash('sha256').update(JSON.stringify({code:data.code,message:data.groupKey??data.message,view:data.view})).digest('hex');
    await client.query("INSERT INTO user_notifications(workspace_id,user_id,id,fingerprint,body) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,user_id,fingerprint) DO UPDATE SET occurrences=user_notifications.occurrences+1,body=excluded.body,is_read=false,is_dismissed=false,updated_at=now()",[this.repository.principal.workspaceId,this.repository.principal.user.id,randomUUID(),fingerprint,data]);
  }
  async list(){
    return this.repository.transaction(async client=>(await client.query('SELECT * FROM user_notifications WHERE workspace_id=$1 AND user_id=$2 ORDER BY updated_at DESC LIMIT 200',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>notificationSchema.parse({...row.body,id:row.id,count:row.occurrences,read:row.is_read,dismissed:row.is_dismissed,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString()})));
  }
  async update(input:unknown){
    const data=z.object({id:z.uuid().optional(),action:z.enum(['read','dismiss','restore'])}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const result=await client.query('UPDATE user_notifications SET is_read=CASE WHEN $4=\'read\' THEN true ELSE is_read END,is_dismissed=CASE WHEN $4=\'dismiss\' THEN true WHEN $4=\'restore\' THEN false ELSE is_dismissed END WHERE workspace_id=$1 AND user_id=$2 AND ($3::uuid IS NULL OR id=$3)',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.id??null,data.action]);
      if(data.id&&!result.rowCount)throw new OperationError('OFE_NOT_FOUND','Notification not found.',404);
    });return this.list();
  }
}
