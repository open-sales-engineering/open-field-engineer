import {describe,expect,it} from 'vitest';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm,chmod} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {Metadata,MetadataKind} from '@tufjs/models';
import {z} from 'zod';

describe('trusted local update-root ceremony tooling',()=>{
  it('creates a real independently keyed authenticated root and rejects unsafe key storage without leaking it',async()=>{
    const root=await mkdtemp(join(tmpdir(),'ofe-update-publisher-'));
    try{
      const keys:Record<'root'|'targets'|'snapshot'|'timestamp',string[]>={root:[],targets:[],snapshot:[],timestamp:[]};
      for(const role of['root','targets','snapshot','timestamp']as const){const path=join(root,`${role}.pem`),pair=generateKeyPairSync('ed25519');await writeFile(path,pair.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});keys[role].push(path);}
      const output=join(root,'repository'),config=join(root,'ceremony.json');await writeFile(config,JSON.stringify({action:'bootstrap',output,keys,rootExpires:new Date(Date.now()+365*86400_000).toISOString()}),{mode:0o600});
      const run=()=>spawnSync(process.execPath,['--import','tsx',resolve('scripts/native-update-repository.ts'),'--config',config],{cwd:resolve('.'),encoding:'utf8',timeout:30_000});
      const created=run();expect(created.status,created.stderr).toBe(0);
      const bytes=await readFile(join(output,'metadata','1.root.json'),'utf8'),metadata=Metadata.fromJSON(MetadataKind.Root,z.record(z.string(),z.json()).parse(JSON.parse(bytes)));expect(()=>metadata.verifyDelegate('root',metadata)).not.toThrow();expect(new Set(Object.values(metadata.signed.roles).flatMap(role=>role.keyIDs)).size).toBe(4);expect(bytes).not.toContain('PRIVATE KEY');
      if(process.platform!=='win32'){await chmod(keys.root[0]!,0o644);const rejected=run();expect(rejected.status).toBe(1);expect(rejected.stderr).toContain('private regular files');expect(rejected.stderr).not.toContain('BEGIN PRIVATE KEY');}
    }finally{await rm(root,{recursive:true,force:true});}
  },45_000);
});
