import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { acceptInviteSchema, inviteSchema, loginSchema, roleSchema, type AuthSession, type UserSummary } from '@ofe/contracts';
import type { PoolClient } from 'pg';
import { Database, demoWorkspaceInfo, requireAdmin, type Principal } from './database.js';
import { constantEqual, hashPassword, opaqueToken, SecretBox, tokenHash, verifyPassword } from './cryptography.js';
import { OperationError } from './errors.js';
import type { ServerConfig } from './config.js';

const userRowSchema = z.object({
  id: z.uuid(), email: z.string(), display_name: z.string(),
  password_hash: z.string().nullable(), is_platform_admin: z.boolean(), is_active: z.boolean(),
});
export function userSummary(row: unknown): UserSummary {
  const user = userRowSchema.parse(row);
  return { id: user.id, email: user.email, displayName: user.display_name, isPlatformAdmin: user.is_platform_admin };
}
export interface AuthenticatedSession {
  hash: string;
  user: UserSummary;
}

export class AuthService {
  private readonly failures = new Map<string, { count: number; reset: number }>();
  private activeHashes = 0;
  private dummyHash = '';
  constructor(readonly database: Database, readonly secrets: SecretBox, readonly config: ServerConfig) {}

  async initialize(): Promise<void> {
    this.dummyHash = await hashPassword(opaqueToken());
    const lock = await this.database.pool.connect();
    try {
      await lock.query('BEGIN');
      await lock.query('SELECT pg_advisory_xact_lock(426117,2)');
      const users = await lock.query('SELECT count(*)::integer AS count FROM users');
      if (users.rows[0]?.count === 0) {
        if (!this.config.OFE_BOOTSTRAP_EMAIL || !this.config.OFE_BOOTSTRAP_PASSWORD) throw new Error('An empty installation requires OFE_BOOTSTRAP_EMAIL and OFE_BOOTSTRAP_PASSWORD.');
        const id = randomUUID();
        const workspaceId = randomUUID();
        await lock.query('INSERT INTO users(id,email,display_name,password_hash,is_platform_admin) VALUES($1,$2,$3,$4,true)', [
          id, this.config.OFE_BOOTSTRAP_EMAIL.toLowerCase(), 'Workspace administrator', await hashPassword(this.config.OFE_BOOTSTRAP_PASSWORD),
        ]);
        await lock.query('INSERT INTO workspaces(id,name) VALUES($1,$2)', [workspaceId, 'Field engineering']);
        await lock.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')", [workspaceId, id]);
      }
      await lock.query('DELETE FROM sessions WHERE expires_at < now() OR last_seen_at < now() - interval \'12 hours\'');
      await lock.query('DELETE FROM oauth_states WHERE expires_at < now()');
      await lock.query('COMMIT');
    } catch (error) { await lock.query('ROLLBACK'); throw error; }
    finally { lock.release(); }
  }

  async login(input: unknown, address: string): Promise<{ token: string; session: AuthSession }> {
    const parsed = loginSchema.parse(input);
    const email = parsed.email.trim().toLowerCase();
    const key = tokenHash(`${address}:${email}`);
    const now = Date.now();
    if (this.failures.size > 10_000) for (const [id, value] of this.failures) if (value.reset < now) this.failures.delete(id);
    const attempts = this.failures.get(key);
    if (attempts && attempts.reset > now && attempts.count >= 8) throw new OperationError('OFE_LOGIN_RATE_LIMIT', 'Too many sign-in attempts. Try again in 15 minutes.', 429);
    if (this.activeHashes >= 4) throw new OperationError('OFE_LOGIN_BUSY', 'Sign-in capacity is temporarily busy. Try again shortly.', 429);
    this.activeHashes++;
    let user: z.infer<typeof userRowSchema> | undefined;
    let valid: boolean;
    try {
      const result = await this.database.pool.query('SELECT * FROM users WHERE email=$1', [email]);
      user = result.rowCount ? userRowSchema.parse(result.rows[0]) : undefined;
      valid = await verifyPassword(parsed.password, user?.password_hash ?? this.dummyHash);
    }
    finally { this.activeHashes--; }
    if (!valid || !user?.is_active || !user.password_hash) {
      this.failures.set(key, { count: attempts && attempts.reset > now ? attempts.count + 1 : 1, reset: attempts && attempts.reset > now ? attempts.reset : now + 900_000 });
      console.warn('[OFE_AUTH] Sign-in rejected.');
      throw new OperationError('OFE_LOGIN', 'Invalid email or password.', 401);
    }
    this.failures.delete(key);
    return this.createSession(userSummary(user));
  }

  async createSession(user: UserSummary, client?: PoolClient): Promise<{ token: string; session: AuthSession }> {
    const token = opaqueToken();
    const hash = tokenHash(token);
    await (client ?? this.database.pool).query("INSERT INTO sessions(id_hash,user_id,expires_at) VALUES($1,$2,now()+interval '7 days')", [hash, user.id]);
    return { token, session: await this.sessionData({ hash, user }, client) };
  }

  async authenticate(token: string | undefined): Promise<AuthenticatedSession> {
    if (!token || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) throw new OperationError('OFE_AUTH_REQUIRED', 'Sign in to continue.', 401);
    const hash = tokenHash(token);
    const result = await this.database.pool.query(`
      SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.id_hash=$1 AND s.expires_at>now() AND s.last_seen_at>now()-interval '12 hours' AND u.is_active=true
    `, [hash]);
    if (!result.rowCount) throw new OperationError('OFE_AUTH_REQUIRED', 'Your session expired. Sign in again.', 401);
    await this.database.pool.query("UPDATE sessions SET last_seen_at=now() WHERE id_hash=$1 AND last_seen_at<now()-interval '1 minute'", [hash]);
    return { hash, user: userSummary(result.rows[0]) };
  }

  async sessionData(session: AuthenticatedSession, client?: PoolClient): Promise<AuthSession> {
    const result = await (client ?? this.database.pool).query(`
      SELECT w.*,m.role FROM memberships m JOIN workspaces w ON w.id=m.workspace_id
      WHERE m.user_id=$1 ORDER BY w.created_at,w.id
    `, [session.user.id]);
    const workspaces=result.rows.map(row=>({...z.object({id:z.uuid(),name:z.string(),role:roleSchema}).parse(row),demo:demoWorkspaceInfo(row)}));
    return { user: session.user, workspaces, csrfToken: this.secrets.csrf(session.hash) };
  }

  async principal(session: AuthenticatedSession, workspaceId: string): Promise<Principal> {
    z.uuid().parse(workspaceId);
    const result = await this.database.pool.query('SELECT w.*,m.role FROM memberships m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=$1 AND m.workspace_id=$2', [session.user.id, workspaceId]);
    if (!result.rowCount) throw new OperationError('OFE_NOT_FOUND', 'Workspace not found.', 404);
    const membership = z.object({ name: z.string(), role: roleSchema }).parse(result.rows[0]);
    return { user: session.user, workspaceId, workspaceName: membership.name, role: membership.role,demo:demoWorkspaceInfo(result.rows[0]) };
  }

  validateCsrf(session: AuthenticatedSession, token: string | undefined) {
    if (!token || !constantEqual(token, this.secrets.csrf(session.hash))) throw new OperationError('OFE_CSRF', 'The request could not be verified. Reload the page and try again.', 403);
  }
  async logout(session: AuthenticatedSession) { await this.database.pool.query('DELETE FROM sessions WHERE id_hash=$1', [session.hash]); }

  async invite(principal: Principal, input: unknown): Promise<{ url: string; expiresAt: string }> {
    requireAdmin(principal);
    if(principal.demo)throw new OperationError('OFE_DEMO_PRIVATE','Demo workspaces are private to their creator and cannot invite other members.',403);
    const draft = inviteSchema.parse(input);
    const token = opaqueToken();
    const expiresAt = new Date(Date.now() + 72 * 3_600_000).toISOString();
    await this.database.transaction(principal, async (client) => {
      await client.query('INSERT INTO invitations(id,workspace_id,email,role,token_hash,expires_at,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)', [
        randomUUID(), principal.workspaceId, draft.email.toLowerCase(), draft.role, tokenHash(token), expiresAt, principal.user.id,
      ]);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action) VALUES($1,$2,'invitation.created')", [principal.workspaceId, principal.user.id]);
    });
    return { url: `${this.config.publicOrigin}/?invite=${encodeURIComponent(token)}`, expiresAt };
  }

  async acceptInvitation(input: unknown): Promise<{ token: string; session: AuthSession }> {
    const parsed = acceptInviteSchema.parse(input);
    const passwordHash = await hashPassword(parsed.password);
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query('SELECT * FROM invitations WHERE token_hash=$1 AND expires_at>now() AND consumed_at IS NULL FOR UPDATE', [tokenHash(parsed.token)]);
      if (!result.rowCount) throw new OperationError('OFE_INVITATION', 'The invitation expired or was already used.', 400);
      const invitation = z.object({ id: z.uuid(), workspace_id: z.uuid(), email: z.string(), role: roleSchema }).parse(result.rows[0]);
      const existing = await client.query('SELECT id FROM users WHERE email=$1', [invitation.email]);
      if (existing.rowCount) throw new OperationError('OFE_INVITATION_ACCOUNT', 'An account already exists. Sign in and accept this invitation from your account.', 409);
      const id = randomUUID();
      await client.query('INSERT INTO users(id,email,display_name,password_hash) VALUES($1,$2,$3,$4)', [id, invitation.email, parsed.displayName, passwordHash]);
      await client.query('INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,$3)', [invitation.workspace_id, id, invitation.role]);
      await client.query('UPDATE invitations SET consumed_at=now() WHERE id=$1', [invitation.id]);
      const session = await this.createSession({ id, email: invitation.email, displayName: parsed.displayName, isPlatformAdmin: false }, client);
      await client.query('COMMIT');
      return session;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async joinInvitation(session: AuthenticatedSession, token: string): Promise<AuthSession> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query('SELECT * FROM invitations WHERE token_hash=$1 AND email=$2 AND expires_at>now() AND consumed_at IS NULL FOR UPDATE', [tokenHash(token), session.user.email]);
      if (!result.rowCount) throw new OperationError('OFE_INVITATION', 'The invitation is invalid for this account or has expired.');
      const invitation = z.object({ id: z.uuid(), workspace_id: z.uuid(), role: roleSchema }).parse(result.rows[0]);
      await client.query('INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT(workspace_id,user_id) DO NOTHING', [invitation.workspace_id, session.user.id, invitation.role]);
      await client.query('UPDATE invitations SET consumed_at=now() WHERE id=$1', [invitation.id]);
      const data = await this.sessionData(session, client);
      await client.query('COMMIT');
      return data;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
}
