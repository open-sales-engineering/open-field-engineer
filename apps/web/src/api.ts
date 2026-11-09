import { z } from 'zod';
import type {
  AppState, AuthSession, FieldClient, JobSummary, PasswordChangeInput, Result, RunEvent, RunRequest,
} from '@ofe/contracts';
import { appErrorSchema, appStateSchema, authSessionSchema, invitationJoinResultSchema, demoWorkspaceResultSchema, discoveredToolSchema, jobSummarySchema, runEventSchema } from '@ofe/contracts/runtime';
import {forgetNativeSession} from './desktop';

export class HttpClient implements FieldClient {
  private session?: AuthSession;
  private workspaceId = '';
  private events?: EventSource;
  private readonly listeners = new Set<(event: RunEvent) => void>();
  private lastEvent = '0';
  private generation=0;

  configure(session: AuthSession, workspaceId = '') {
    const previousDemo=this.session?.workspaces.find(workspace=>workspace.id===this.workspaceId)?.demo;
    const nextDemo=session.workspaces.find(workspace=>workspace.id===workspaceId)?.demo;
    const changed = this.workspaceId !== workspaceId || this.session?.user.id !== session.user.id || this.session?.csrfToken!==session.csrfToken || previousDemo?.generation!==nextDemo?.generation;
    this.session = session;
    this.workspaceId = workspaceId;
    if (changed) {
      forgetNativeSession(workspaceId?{userId:session.user.id,workspaceId}:undefined);
      this.generation++;
      this.events?.close();
      this.events = undefined;
      this.lastEvent = '0';
      if(workspaceId)localStorage.setItem('ofe.workspaceId', workspaceId);
      this.connectEvents();
    }
  }
  clear() {
    forgetNativeSession(undefined,true);
    this.generation++;
    this.events?.close(); this.events = undefined;
    this.session = undefined; this.workspaceId = ''; this.lastEvent = '0';
  }

  async request<T>(path: string, schema: z.ZodType<T>, method = 'GET', body?: unknown): Promise<Result<T>> {
    const generation=this.generation;
    const demoGeneration=this.session?.workspaces.find(workspace=>workspace.id===this.workspaceId)?.demo?.generation;
    try {
      const response = await fetch(`/api/v1${path}`, {
        method, credentials: 'same-origin', cache: 'no-store',
        headers: {
          ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
          ...(this.workspaceId ? { 'X-OFE-Workspace': this.workspaceId } : {}),
          ...(demoGeneration?{'X-OFE-Demo-Generation':String(demoGeneration)}:{}),
          ...(this.session ? { 'X-OFE-CSRF': this.session.csrfToken } : {}),
        },
        ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
      });
      const value: unknown = await response.json();
      if(generation!==this.generation)return{ok:false,error:{code:'OFE_CONTEXT_CHANGED',message:'The active account/workspace session changed while this request was running. Reload its current state.'}};
      if (!response.ok) {
        const error = z.object({ ok: z.literal(false), error: appErrorSchema }).safeParse(value);
        if (error.success) {
          if (response.status === 401 && error.data.error.code === 'OFE_AUTH_REQUIRED') {
            if(this.session)window.dispatchEvent(new Event('ofe:auth-required'));
          }
          else if(!path.startsWith('/notifications'))window.dispatchEvent(new CustomEvent('ofe:client-error',{detail:error.data.error}));
          return error.data;
        }
        return { ok: false, error: { code: 'OFE_HTTP', message: `The server returned HTTP ${response.status}. Check the server and try again.` } };
      }
      const envelope = z.object({ ok: z.literal(true), value: schema }).safeParse(value);
      if (!envelope.success) return { ok: false, error: { code: 'OFE_RESPONSE', message: 'The server response did not match this client. Update the client or server.' } };
      return { ok: true, value: envelope.data.value };
    } catch {
      return { ok: false, error: { code: 'OFE_NETWORK', message: 'The server could not be reached. Check the connection; server-owned tasks continue while disconnected.' } };
    }
  }
  getSession() { return this.request('/auth/session', authSessionSchema); }
  authOptions() { return this.request('/auth/options', z.object({ password: z.boolean(), oidc: z.boolean(),developmentLogin:z.boolean().default(false),initialPasswordChangeRequired:z.boolean().default(false) })); }
  changePassword(input:PasswordChangeInput){return this.request('/auth/password/changes',authSessionSchema,'POST',input);}
  login(email: string, password: string) { return this.request('/auth/login', authSessionSchema, 'POST', { email, password }); }
  acceptInvitation(token: string, displayName: string, password: string) { return this.request('/auth/invitations/accept', authSessionSchema, 'POST', { token, displayName, password }); }
  logout() { return this.request('/auth/logout', z.null(), 'POST'); }
  startSso(invitation?: string, link = false) { return this.request('/auth/oidc/authorizations', z.object({ url: z.url() }), 'POST', { invitation, link }); }
  invite(email: string, role: string) { return this.request('/invitations', z.object({ url: z.url(), expiresAt: z.iso.datetime() }), 'POST', { email, role }); }
  joinInvitation(token: string) { return this.request('/auth/invitations/join', invitationJoinResultSchema, 'POST', { token }); }
  createDemoWorkspace(){return this.request('/demo-workspaces',demoWorkspaceResultSchema,'POST');}
  resetDemoWorkspace(id:string,expectedGeneration:number){return this.request(`/demo-workspaces/${id}/resets`,demoWorkspaceResultSchema,'POST',{expectedGeneration,confirm:true});}

  load() { return this.request('/state', appStateSchema); }
  mutate(mutation: Parameters<FieldClient['mutate']>[0]) { return this.request('/workspace/mutations', appStateSchema, 'POST', mutation); }
  saveProvider(input: Parameters<FieldClient['saveProvider']>[0]) { return this.request(`/providers/${input.config.id}`, appStateSchema, 'PUT', input); }
  removeProvider(id: string) { return this.request(`/providers/${id}`, appStateSchema, 'DELETE'); }
  listModels(id: string) { return this.request(`/providers/${id}/models`, z.array(z.string())); }
  saveConnector(input: Parameters<FieldClient['saveConnector']>[0]) { return this.request(`/connectors/${input.config.id}`, appStateSchema, 'PUT', input); }
  removeConnector(id: string) { return this.request(`/connectors/${id}`, appStateSchema, 'DELETE'); }
  discoverTools(id: string) { return this.request(`/connectors/${id}/discoveries`, z.array(discoveredToolSchema), 'POST'); }
  authorizeConnector(id: string) { return this.request(`/connectors/${id}/authorizations`, z.object({ url: z.url() }), 'POST'); }
  disconnectConnector(id: string) { return this.request(`/connectors/${id}/disconnections`, appStateSchema, 'POST'); }
  async run(request: RunRequest): Promise<Result<AppState>> {
    const result = await this.request('/jobs', jobSummarySchema, 'POST', request);
    if (!result.ok) return result;
    return this.waitForJob(result.value);
  }
  private async waitForJob(first: JobSummary): Promise<Result<AppState>> {
    let job = first;
    while (['queued','running','waiting_approval'].includes(job.status)) {
      if (job.approval) for (const listener of this.listeners) listener(job.approval);
      else for (const listener of this.listeners) listener({ type: 'progress', runId: job.id, message: job.progress || 'Queued on the server...' });
      await new Promise((resolve) => setTimeout(resolve, 750));
      const next = await this.request(`/jobs/${job.id}`, jobSummarySchema);
      if (!next.ok) return next;
      job = next.value;
    }
    if (job.status !== 'completed') return { ok: false, error: job.error ?? { code: 'OFE_CANCELLED', message: 'Task cancelled. No completed draft was saved.' } };
    return this.load();
  }
  async cancelRun(id: string): Promise<Result<void>> {
    const result = await this.request(`/jobs/${id}/cancellations`, z.null(), 'POST');
    return result.ok ? { ok: true, value: undefined } : result;
  }
  async decideTool(id: string, callId: string, approved: boolean): Promise<Result<void>> {
    const result = await this.request(`/jobs/${id}/decisions`, z.null(), 'POST', { callId, approved });
    return result.ok ? { ok: true, value: undefined } : result;
  }
  private connectEvents() {
    if (!this.workspaceId || !this.session || !this.listeners.size || this.events) return;
    const demoGeneration=this.session.workspaces.find(workspace=>workspace.id===this.workspaceId)?.demo?.generation;
    const events = new EventSource(`/api/v1/events?workspace=${encodeURIComponent(this.workspaceId)}&after=${this.lastEvent}${demoGeneration?`&demoGeneration=${demoGeneration}`:''}`);
    this.events = events;
    events.onmessage = (message) => {
      try {
        const event = runEventSchema.parse(JSON.parse(message.data));
        if (message.lastEventId) this.lastEvent = message.lastEventId;
        for (const listener of this.listeners) listener(event);
      } catch { console.error('[OFE_EVENTS] Invalid task event from server.'); }
    };
    events.addEventListener('disconnected', () => {
      events.close(); if (this.events === events) this.events = undefined;
      window.dispatchEvent(new Event('ofe:auth-required'));
    });
    events.addEventListener('demo-reset',()=>{
      if(this.events!==events)return;
      events.close();this.events=undefined;
      window.dispatchEvent(new CustomEvent('ofe:demo-reset',{detail:this.workspaceId}));
    });
  }
  onRunEvent(callback: (event: RunEvent) => void) {
    this.listeners.add(callback);
    this.connectEvents();
    return () => {
      this.listeners.delete(callback);
      if (!this.listeners.size) { this.events?.close(); this.events = undefined; }
    };
  }
  download(filename: string, content: string, type: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  downloadBytes(filename:string,bytes:Uint8Array,type:string){
    const data=new Uint8Array(bytes);
    const url=URL.createObjectURL(new Blob([data.buffer],{type}));
    const anchor=document.createElement('a');anchor.href=url;anchor.download=filename;anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async exportWorkspace(): Promise<Result<boolean>> {
    const result = await this.request('/workspace/export', z.object({
      format: z.literal('open-field-engineer-workspace'), schemaVersion: z.number(), exportedAt: z.string(), workspace: appStateSchema.shape.workspace,
    }));
    if (!result.ok) return result;
    this.download(`open-field-engineer-${new Date().toISOString().slice(0,10)}.json`, JSON.stringify(result.value, null, 2), 'application/json');
    return { ok: true, value: true };
  }
  async exportArtifact(id: string): Promise<Result<boolean>> {
    const result = await this.request(`/artifacts/${id}/export`, z.object({ title: z.string(), content: z.string() }));
    if (!result.ok) return result;
    this.download(`${result.value.title.replace(/[^A-Za-z0-9 _-]/g,'').slice(0,80) || 'draft'}.md`, result.value.content, 'text/markdown');
    return { ok: true, value: true };
  }
  async copyText(text: string): Promise<Result<void>> {
    try { await navigator.clipboard.writeText(text); return { ok: true, value: undefined }; }
    catch { return { ok: false, error: { code: 'OFE_CLIPBOARD', message: 'Clipboard access failed. Select and copy the content manually.' } }; }
  }
  async openLink(value: string): Promise<Result<void>> {
    try {
      const url = new URL(value);
      if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported link');
      window.open(url.toString(), '_blank', 'noopener,noreferrer');
      return { ok: true, value: undefined };
    } catch { return { ok: false, error: { code: 'OFE_LINK', message: 'Only HTTP(S) links without embedded credentials can be opened.' } }; }
  }
}
export const client = new HttpClient();
