import pg, { type PoolClient } from 'pg';
import { z } from 'zod';
import { OperationError } from './errors.js';
import {roleSchema,demoWorkspaceInfoSchema,type DemoWorkspaceInfo,type WorkspaceRole,type UserSummary} from '@ofe/contracts';
import type {OperationalLog} from '../../../packages/platform/src/operational-log.js';

export interface Principal {
  user: UserSummary;
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  demo?:DemoWorkspaceInfo;
}

const demoRowSchema=z.object({
  demo_owner_id:z.uuid().nullable(),demo_dataset_version:z.number().int().nullable(),
  demo_generation:z.number().int().nullable(),demo_seeded_at:z.coerce.date().nullable(),
});
export function demoWorkspaceInfo(row:unknown):DemoWorkspaceInfo|undefined{
  const value=demoRowSchema.parse(row);
  if(!value.demo_owner_id)return undefined;
  return demoWorkspaceInfoSchema.parse({datasetVersion:value.demo_dataset_version,generation:value.demo_generation,seededAt:value.demo_seeded_at?.toISOString()});
}
export function requireLiveWorkspace(principal:Principal):void{
  if(principal.demo)throw new OperationError('OFE_DEMO_LIVE_DISABLED','This demo contains recorded synthetic samples. Live models, credentials, external sources and automation are disabled. Switch to a regular workspace for live operations.',403);
}

export class Database {
  readonly pool: pg.Pool;
  operationalLog?:OperationalLog;
  storageAdmission?:()=>Promise<void>;
  private closing=false;
  private fence?:pg.Client;
  private fenceLost=false;
  constructor(readonly connectionString: string) {
    this.pool = new pg.Pool({
      connectionString,
      max: 12,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      application_name: 'open-field-engineer',
    });
    this.pool.on('error', () => {if(!this.closing)console.error('[OFE_DATABASE] Idle database connection failed.');});
  }

  async acquireRuntimeFence(){
    const client=new pg.Client({connectionString:this.connectionString,connectionTimeoutMillis:5000,application_name:'ofe-runtime-fence'});
    client.on('error',()=>{this.fenceLost=true;if(!this.closing)console.error('[OFE_DATABASE_FENCE] Runtime maintenance admission was lost. New work is refused.');});
    try{await client.connect();if(!(await client.query('SELECT pg_try_advisory_lock_shared(426117,9001) AS admitted')).rows[0]?.admitted)throw new OperationError('OFE_DATABASE_MAINTENANCE','Trusted database maintenance is active. New runtimes must wait for the operator to finish.',503);this.fence=client;}
    catch(error){await client.end();throw error;}
  }
  async assertAdmission(){
    if(this.fenceLost)throw new OperationError('OFE_DATABASE_FENCE','This runtime lost its maintenance fence. Restart through the trusted operator; new work is refused.',503);
    await this.storageAdmission?.();
  }

  async assertRuntimeRole(): Promise<void> {
    const result = await this.pool.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    const role = z.object({ rolsuper: z.boolean(), rolbypassrls: z.boolean() }).parse(result.rows[0]);
    if (role.rolsuper || role.rolbypassrls) {
      throw new Error('The runtime database role must not be a superuser or bypass row security. Run npm run db:migrate and use the ofe_app connection.');
    }
  }

  async transaction<T>(principal: Principal, action: (client: PoolClient) => Promise<T>): Promise<T> {
    await this.assertAdmission();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('ofe.user_id', $1, true), set_config('ofe.workspace_id', $2, true)", [principal.user.id, principal.workspaceId]);
      const membership = await client.query('SELECT m.role,w.* FROM memberships m JOIN users u ON u.id=m.user_id AND u.is_active=true JOIN workspaces w ON w.id=m.workspace_id WHERE m.workspace_id = $1 AND m.user_id = $2', [principal.workspaceId, principal.user.id]);
      if (!membership.rowCount) throw new OperationError('OFE_MEMBERSHIP', 'Workspace access was revoked.', 403);
      let workspace=membership.rows[0];
      if(workspace.demo_owner_id){
        workspace=(await client.query('SELECT * FROM workspaces WHERE id=$1 FOR UPDATE',[principal.workspaceId])).rows[0];
        if(!workspace||workspace.demo_owner_id!==principal.user.id)throw new OperationError('OFE_MEMBERSHIP','This demo workspace is private to its creator.',403);
      }
      const demo=demoWorkspaceInfo(workspace);
      if(principal.demo?.generation!==demo?.generation)throw new OperationError('OFE_DEMO_CHANGED','The demo was reset while this operation was starting. Reload its current data before continuing.',409);
      principal.demo=demo;
      principal.role=roleSchema.parse(membership.rows[0]?.role);
      const result = await action(client);
      await this.assertAdmission();
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async close() { this.closing=true;try{await this.pool.end();}finally{await this.fence?.end();} }
}

export function requireWrite(principal: Principal): void {
  if (principal.role === 'viewer') throw new OperationError('OFE_FORBIDDEN', 'This workspace role is read-only.', 403);
}
export function requireAdmin(principal: Principal): void {
  if (principal.role !== 'owner' && principal.role !== 'admin') throw new OperationError('OFE_FORBIDDEN', 'Workspace administration permission is required.', 403);
}
