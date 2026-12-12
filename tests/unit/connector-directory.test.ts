import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {connectorCategories,connectorConfigSchema,connectorDirectory,connectorDirectoryIds,connectorTiers,directoryConnector} from '@ofe/contracts';

const ids=(tier:number)=>connectorDirectory.filter(entry=>entry.tier===tier).map(entry=>entry.id).sort();

describe('connector directory',()=>{
  it('ships the tiered services every workspace can connect',()=>{
    expect(ids(1)).toEqual(['atlassian','expensify','github','gmail','google-calendar','google-docs','google-drive','google-sheets','hubspot','microsoft-365','salesforce','vanta']);
    expect(ids(2)).toEqual(['asana','brex','canva','datadog','figma','fireflies','linear','navan','notion','posthog','stripe','zoom']);
    expect(ids(3)).toEqual(['clickup','ramp']);
    expect(ids(4).length).toBeGreaterThan(10);
  });
  it('describes each entry with a remote HTTPS endpoint and a usable sign-in route',()=>{
    expect(new Set(connectorDirectoryIds).size).toBe(connectorDirectoryIds.length);
    expect(new Set(connectorDirectory.map(entry=>entry.name)).size).toBe(connectorDirectory.length);
    for(const entry of connectorDirectory){
      expect(Object.keys(connectorTiers)).toContain(String(entry.tier));
      expect(Object.keys(connectorCategories)).toContain(entry.category);
      expect(entry.description.length).toBeGreaterThan(10);expect(entry.setup.length).toBeGreaterThan(10);
      for(const url of[entry.url,...entry.variants?.map(variant=>variant.url)??[]]){
        const parsed=new URL(url);
        expect(parsed.protocol).toBe('https:');expect(parsed.username+parsed.password+parsed.search+parsed.hash).toBe('');
      }
      if(entry.variants)expect(entry.variants.map(variant=>variant.url)).toContain(entry.url);
      if(entry.docsUrl)expect(new URL(entry.docsUrl).protocol).toBe('https:');
      expect(entry.authentication.length).toBeGreaterThan(0);
      if(entry.authentication[0]==='registered')expect(entry.issuer,`${entry.id} needs the issuer that owns its registered client`).toMatch(/^https:\/\//);
      if(entry.issuer)expect(new URL(entry.issuer).protocol).toBe('https:');
    }
  });
  it('builds a valid connection from every entry without seeded credentials',()=>{
    for(const entry of connectorDirectory){
      const mode=entry.authentication[0];
      const config={id:'11111111-1111-4111-8111-111111111111',label:entry.name,kind:'mcp',preset:entry.id,url:entry.url,keyMode:'none',enabled:false,allowedTools:[],
        ...(mode==='token'?{authMode:'token'}:{authMode:'oauth',oauth:mode==='dynamic'?{registration:'dynamic',scopes:entry.scopes??[],...entry.oauth}:{registration:'registered',clientId:'synthetic-client',issuer:entry.issuer,scopes:entry.scopes??[],...entry.oauth}})};
      expect(connectorConfigSchema.safeParse(config).success,entry.id).toBe(true);
    }
    // Google issues a renewable sign-in only on request, and Microsoft rejects the resource parameter.
    for(const id of['google-drive','gmail','google-calendar'] as const)expect(directoryConnector(id)?.oauth?.authorizationParameters).toEqual({access_type:'offline',prompt:'consent'});
    expect(directoryConnector('microsoft-365')).toMatchObject({oauth:{resourceIndicator:false},scopes:expect.arrayContaining(['offline_access'])});
    expect(directoryConnector('linear')?.name).toBe('Linear');
    expect(directoryConnector(undefined)).toBeUndefined();
  });
  it('documents every entry',()=>{
    const guide=readFileSync(new URL('../../docs/connector-directory.md',import.meta.url),'utf8');
    for(const entry of connectorDirectory)expect(guide,`Run node scripts/connector-directory-doc.mjs for ${entry.id}`).toContain(`| \`${entry.url}\``);
  });
  it('keeps registered and automatic OAuth clients distinct',()=>{
    const base={id:'11111111-1111-4111-8111-111111111111',label:'Synthetic',kind:'mcp',url:'https://mcp.example.test/mcp',keyMode:'none',enabled:false,allowedTools:[],authMode:'oauth'};
    expect(connectorConfigSchema.safeParse({...base,oauth:{registration:'dynamic',scopes:[]}}).success).toBe(true);
    expect(connectorConfigSchema.safeParse({...base,oauth:{registration:'dynamic',clientId:'synthetic-client',scopes:[]}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...base,oauth:{registration:'dynamic',issuer:'https://login.example.test',scopes:[]}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...base,oauth:{scopes:[]}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...base,oauth:{clientId:'synthetic-client',issuer:'https://login.example.test',scopes:[]}}).success).toBe(true);
    expect(connectorConfigSchema.safeParse({...base,preset:'unknown-service',oauth:{registration:'dynamic',scopes:[]}}).success).toBe(false);
  });
});
