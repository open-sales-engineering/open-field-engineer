import { randomUUID } from 'node:crypto';
import * as oidc from 'openid-client';
import { z } from 'zod';
import { AuthService, userSummary, type AuthenticatedSession } from './auth.js';
import { opaqueToken, tokenHash } from './cryptography.js';
import { OperationError } from './errors.js';

const stateSchema = z.object({
  verifier: z.string(), nonce: z.string(), inviteToken: z.string().optional(), linkUserId: z.uuid().optional(),
});

export class OidcService {
  private configuration?: Promise<oidc.Configuration>;
  constructor(private readonly auth: AuthService) {}
  get enabled() { return Boolean(this.auth.config.OFE_OIDC_ISSUER && this.auth.config.OFE_OIDC_CLIENT_ID); }

  private async client(): Promise<oidc.Configuration> {
    if (!this.enabled) throw new OperationError('OFE_SSO_DISABLED', 'SSO is not configured on this server.', 503);
    this.configuration ??= (async () => {
      const issuer = new URL(this.auth.config.OFE_OIDC_ISSUER!);
      const insecureTest = this.auth.config.NODE_ENV !== 'production' && issuer.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(issuer.hostname);
      if (issuer.protocol !== 'https:' && !insecureTest) throw new OperationError('OFE_SSO_CONFIG', 'The identity provider must use HTTPS.', 503);
      return oidc.discovery(issuer, this.auth.config.OFE_OIDC_CLIENT_ID!, this.auth.config.OFE_OIDC_CLIENT_SECRET,
        undefined, { timeout: 15, ...(insecureTest ? { execute: [oidc.allowInsecureRequests] } : {}) });
    })();
    try { return await this.configuration; }
    catch {
      this.configuration = undefined;
      throw new OperationError('OFE_SSO_UNAVAILABLE', 'The identity provider could not be contacted. Check the server SSO configuration.', 503);
    }
  }

  async start(inviteToken?: string, session?: AuthenticatedSession): Promise<{ url: string; browserToken: string }> {
    if (inviteToken) z.string().min(32).max(200).parse(inviteToken);
    const config = await this.client();
    const state = opaqueToken();
    const hash = tokenHash(state);
    const browserToken = opaqueToken();
    const verifier = oidc.randomPKCECodeVerifier();
    const nonce = opaqueToken();
    await this.auth.database.pool.query(`
      INSERT INTO oauth_states(state_hash,browser_hash,purpose,user_id,encrypted_payload,expires_at)
      VALUES($1,$2,'oidc',$3,$4,now()+interval '10 minutes')
    `, [hash, tokenHash(browserToken), session?.user.id ?? null,
      this.auth.secrets.encrypt(JSON.stringify({ verifier, nonce, inviteToken, linkUserId: session?.user.id }), `oidc:${hash}`)]);
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: `${this.auth.config.publicOrigin}/api/v1/auth/oidc/callback`,
      response_type: 'code', scope: 'openid profile email',
      state, nonce, code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    });
    return { url: url.toString(), browserToken };
  }

  async callback(url: URL, browserToken: string | undefined, currentSession?: AuthenticatedSession) {
    const state = url.searchParams.get('state');
    if (!state || !browserToken) throw new OperationError('OFE_SSO_STATE', 'SSO state is missing. Start sign-in again.', 400);
    const hash = tokenHash(state);
    const consumed = await this.auth.database.pool.query(`
      DELETE FROM oauth_states WHERE state_hash=$1 AND browser_hash=$2 AND purpose='oidc' AND expires_at>now() RETURNING encrypted_payload
    `, [hash, tokenHash(browserToken)]);
    if (!consumed.rowCount) throw new OperationError('OFE_SSO_STATE', 'SSO state expired or was already used. Start sign-in again.', 400);
    const row = z.object({ encrypted_payload: z.string() }).parse(consumed.rows[0]);
    const saved = stateSchema.parse(JSON.parse(this.auth.secrets.decrypt(row.encrypted_payload, `oidc:${hash}`)));
    if (saved.linkUserId && saved.linkUserId !== currentSession?.user.id) {
      throw new OperationError('OFE_SSO_LINK', 'Sign in to the original account before linking SSO.', 403);
    }
    const config = await this.client();
    let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;
    try {
      tokens = await oidc.authorizationCodeGrant(config, url, {
        expectedState: state, expectedNonce: saved.nonce, pkceCodeVerifier: saved.verifier, idTokenExpected: true,
      });
    } catch { throw new OperationError('OFE_SSO_RESPONSE', 'The identity provider response could not be verified. Start sign-in again.', 401); }
    const claims = tokens.claims();
    if (!claims) throw new OperationError('OFE_SSO_IDENTITY', 'The identity provider returned no verified identity.', 401);
    const identity = z.object({ sub: z.string().min(1), email: z.email(), email_verified: z.literal(true), name: z.string().max(200).optional() }).safeParse(claims);
    if (!identity.success) throw new OperationError('OFE_SSO_IDENTITY', 'SSO requires a verified email address from the configured identity provider.', 401);
    const issuer = config.serverMetadata().issuer;
    const email = identity.data.email.toLowerCase();
    const client = await this.auth.database.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`oidc:${issuer}:${identity.data.sub}`]);
      const existing = await client.query(`
        SELECT u.* FROM external_identities i JOIN users u ON u.id=i.user_id
        WHERE i.issuer=$1 AND i.subject=$2 AND u.is_active=true
      `, [issuer, identity.data.sub]);
      let user,joinedWorkspaceId:string|undefined;
      if (existing.rowCount) {
        user = userSummary(existing.rows[0]);
        if (saved.linkUserId && saved.linkUserId !== user.id) throw new OperationError('OFE_SSO_LINK', 'This SSO identity is linked to another account.', 409);
      } else if (saved.linkUserId && currentSession) {
        if (currentSession.user.email !== email) throw new OperationError('OFE_SSO_LINK', 'The verified SSO email must match the signed-in account.', 403);
        user = currentSession.user;
        await client.query('INSERT INTO external_identities(issuer,subject,user_id) VALUES($1,$2,$3)', [issuer, identity.data.sub, user.id]);
      } else {
        if (!saved.inviteToken) throw new OperationError('OFE_SSO_INVITATION', 'An invitation is required. Existing accounts must sign in with their password and explicitly link SSO.', 403);
        const invitationRows = await client.query('SELECT * FROM invitations WHERE token_hash=$1 AND email=$2 AND consumed_at IS NULL AND expires_at>now() FOR UPDATE', [tokenHash(saved.inviteToken), email]);
        if (!invitationRows.rowCount) throw new OperationError('OFE_SSO_INVITATION', 'The invitation is invalid for this identity or has expired.', 403);
        const invitation = z.object({ id: z.uuid(), workspace_id: z.uuid(), role: z.string() }).parse(invitationRows.rows[0]);
        const collision = await client.query('SELECT id FROM users WHERE email=$1', [email]);
        if (collision.rowCount) throw new OperationError('OFE_SSO_LINK', 'This email already has an account. Sign in and link SSO from your account.', 409);
        user = { id: randomUUID(), email, displayName: identity.data.name ?? 'Workspace member', isPlatformAdmin: false };
        await client.query('INSERT INTO users(id,email,display_name) VALUES($1,$2,$3)', [user.id, email, user.displayName]);
        await client.query('INSERT INTO external_identities(issuer,subject,user_id) VALUES($1,$2,$3)', [issuer, identity.data.sub, user.id]);
        await client.query('INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,$3)', [invitation.workspace_id, user.id, invitation.role]);
        await client.query('UPDATE invitations SET consumed_at=now() WHERE id=$1', [invitation.id]);
        joinedWorkspaceId=invitation.workspace_id;
      }
      if (currentSession) await client.query('DELETE FROM sessions WHERE id_hash=$1', [currentSession.hash]);
      const session = await this.auth.createSession(user, client);
      if(saved.inviteToken&&!joinedWorkspaceId){
        if(user.email!==email)throw new OperationError('OFE_SSO_INVITATION','The verified SSO email must match the invited account.',403);
        const joined=await this.auth.joinInvitation({hash:tokenHash(session.token),user:session.session.user},saved.inviteToken,client);
        session.session=joined;joinedWorkspaceId=joined.joinedWorkspaceId;
      }
      await client.query('COMMIT');
      return {...session,joinedWorkspaceId};
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
}
