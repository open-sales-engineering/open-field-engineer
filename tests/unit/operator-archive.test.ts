import {describe,it,expect} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,rm,lstat,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {archiveManifestSchema,encryptFullArchive,decryptFullArchive,fileDigest,type ArchiveLimits} from '../../apps/server/src/operator/archive';

describe('whole-server streaming authenticated encrypted archives',()=>{
  it('restores every private/root file and ownership, rejects wrong passphrases, changed bytes, links and nonempty destinations',async()=>{
    const root=await mkdtemp(join(tmpdir(),'ofe-full-backup-')),source=join(root,'source'),uid=process.getuid?.()??0,gid=process.getgid?.()??0,limits:ArchiveLimits={maxBytes:1_048_576,maxEntries:100,owners:new Set([`${uid}:${gid}`])},passphrase='Synthetic independent archive passphrase 42!';
    try{
      await mkdir(source);for(const name of['postgres','business','secrets'])await mkdir(join(source,name),{mode:0o700});
      const documents=[['postgres/global-control','Synthetic whole-database bytes'],['business/peer-private.md','Synthetic peer career evidence, never workspace HTTP'],['secrets/master.key','synthetic-private-master-key']];
      for(const [path,value]of documents)await writeFile(join(source,path!),value!,{mode:0o600});
      const manifest=archiveManifestSchema.parse({format:'open-field-engineer-full-state',version:1,archiveId:randomUUID(),installationId:randomUUID(),generationId:randomUUID(),createdAt:new Date().toISOString(),postgresImage:`sha256:${'a'.repeat(64)}`,serverImage:`sha256:${'b'.repeat(64)}`,architecture:process.arch,databaseMajor:18}),archive=join(root,'encrypted.ofebkp'),result=await encryptFullArchive(source,archive,passphrase,manifest,limits);
      const cipher=await readFile(archive);for(const [,value]of documents)expect(cipher.includes(Buffer.from(value!))).toBe(false);
      const restored=join(root,'restored');expect(await decryptFullArchive(archive,restored,passphrase,result.sha256,limits)).toEqual(manifest);
      for(const [path,value]of documents){expect(await readFile(join(restored,path!),'utf8')).toBe(value);const stat=await lstat(join(restored,path!));expect([stat.uid,stat.gid,stat.mode&0o777]).toEqual([uid,gid,0o600]);}
      const wrong=join(root,'wrong');await expect(decryptFullArchive(archive,wrong,'Wrong synthetic passphrase for archive',result.sha256,limits)).rejects.toThrow();await expect(lstat(wrong)).rejects.toMatchObject({code:'ENOENT'});
      await expect(decryptFullArchive(archive,restored,passphrase,result.sha256,limits)).rejects.toThrow();expect(await readFile(join(restored,'secrets/master.key'),'utf8')).toBe('synthetic-private-master-key');
      const changed=Buffer.from(cipher);changed[60]=changed[60]!^1;await writeFile(archive,changed);await expect(decryptFullArchive(archive,join(root,'corrupt'),passphrase,result.sha256,limits)).rejects.toThrow(/changed/);
      await expect(decryptFullArchive(archive,join(root,'corrupt-auth'),passphrase,await fileDigest(archive),limits)).rejects.toThrow();
      await symlink(join(root,'outside'),join(source,'business/link'));await expect(encryptFullArchive(source,join(root,'linked.ofebkp'),passphrase,manifest,limits)).rejects.toThrow(/non-linked/);
    }finally{await rm(root,{recursive:true,force:true});}
  },20_000);
});
