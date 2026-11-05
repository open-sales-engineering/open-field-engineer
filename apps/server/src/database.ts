import pg, { type PoolClient } from 'pg';
import { z } from 'zod';
import { OperationError } from './errors.js';
import {roleSchema,type WorkspaceRole,type UserSummary} from '@ofe/contracts';
import type {OperationalLog} from '../../../packages/platform/src/operational-log.js';

export interface Principal {
  user: UserSummary;
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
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
      const membership = await client.query('SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id AND u.is_active=true WHERE m.workspace_id = $1 AND m.user_id = $2', [principal.workspaceId, principal.user.id]);
      if (!membership.rowCount) throw new OperationError('OFE_MEMBERSHIP', 'Workspace access was revoked.', 403);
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
