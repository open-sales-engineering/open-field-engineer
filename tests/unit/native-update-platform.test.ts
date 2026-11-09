import {describe,expect,it,vi} from 'vitest';
import {PlatformUpdateVerifier,type VerificationCommand} from '../../apps/desktop/src/update-platform';
import type {UpdatePolicy} from '@ofe/contracts/domain';
import {mkdtemp,rm,open} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const policy:UpdatePolicy={format:'open-field-engineer-tuf',schemaVersion:1,metadataUrl:'https://updates.example.test/metadata',targetsUrl:'https://updates.example.test/targets',targetPath:'native/darwin-arm64.dmg',bootstrapSha256:'0'.repeat(64),platform:'darwin',arch:'arm64',channel:'stable',appId:'org.opensalesengineering.fieldengineer',signer:{kind:'apple',teamId:'ABCDE12345'}};
describe('fixed native signature/notarization enforcement',()=>{
  it('requires the current signed app identity plus pinned artifact signer and successful OS assessment',async()=>{
    const run=vi.fn<VerificationCommand>().mockImplementation(async(_executable,args)=>({code:0,stdout:'',stderr:args.includes('--display')?'Identifier=org.opensalesengineering.fieldengineer\nTeamIdentifier=ABCDE12345\n':''}));
    await new PlatformUpdateVerifier('darwin','/synthetic/Open Field Engineer.app/Contents/MacOS/open-field-engineer',true,run).verify('/synthetic/cache/exact.dmg',policy,AbortSignal.timeout(1000));
    expect(run.mock.calls.some(([executable,args])=>executable==='/usr/sbin/spctl'&&args.includes('context:primary-signature'))).toBe(true);expect(run.mock.calls.filter(([executable])=>executable==='/usr/bin/codesign')).toHaveLength(4);
  });
  it('rejects a wrong current publisher, failed notarization or development app without an installer action',async()=>{
    const run=vi.fn<VerificationCommand>().mockResolvedValue({code:0,stdout:'',stderr:'Identifier=org.opensalesengineering.fieldengineer\nTeamIdentifier=WRONG12345\n'});
    await expect(new PlatformUpdateVerifier('darwin','/synthetic/App.app/Contents/MacOS/app',true,run).verifyCurrent(policy,AbortSignal.timeout(1000))).rejects.toMatchObject({code:'OFE_UPDATE_APP_SIGNATURE'});
    run.mockImplementation(async(executable,args)=>({code:executable==='/usr/sbin/spctl'?1:0,stdout:'',stderr:args.includes('--display')?'Identifier=org.opensalesengineering.fieldengineer\nTeamIdentifier=ABCDE12345\n':''}));
    await expect(new PlatformUpdateVerifier('darwin','/synthetic/App.app/Contents/MacOS/app',true,run).verify('/synthetic/cache/exact.dmg',policy,AbortSignal.timeout(1000))).rejects.toMatchObject({code:'OFE_UPDATE_NOTARIZATION'});
    run.mockClear();await expect(new PlatformUpdateVerifier('darwin','/synthetic/Electron',false,run).verifyCurrent(policy,AbortSignal.timeout(1000))).rejects.toMatchObject({code:'OFE_UPDATE_DEVELOPMENT'});expect(run).not.toHaveBeenCalled();
  });
  it('uses a literal environment path in the fixed Authenticode checker, not executable argument interpolation',async()=>{
    const thumbprint='A'.repeat(40),run=vi.fn<VerificationCommand>().mockResolvedValue({code:0,stdout:JSON.stringify({Status:'Valid',Thumbprint:thumbprint}),stderr:''});
    const windows={...policy,platform:'win32' as const,targetPath:'native/win32-x64.msi',arch:'x64' as const,signer:{kind:'authenticode' as const,certificateThumbprint:thumbprint}};
    await new PlatformUpdateVerifier('win32','C:\\synthetic\\Open Field Engineer.exe',true,run).verify('C:\\synthetic\\quoted & installer.msi',windows,AbortSignal.timeout(1000));
    expect(run).toHaveBeenCalledTimes(2);expect(run.mock.calls[1]?.[1].join(' ')).not.toContain('quoted & installer');expect(run.mock.calls[1]?.[3]).toEqual({OFE_VERIFY_INSTALLER:'C:\\synthetic\\quoted & installer.msi'});
  });
  it('assesses an extracted signed app identity and notarization rather than treating an unsigned ZIP as an installer',async()=>{
    const run=vi.fn<VerificationCommand>().mockImplementation(async(_executable,args)=>({code:0,stdout:'',stderr:args.includes('--display')?'Identifier=org.opensalesengineering.fieldengineer\nTeamIdentifier=ABCDE12345\n':''}));
    await new PlatformUpdateVerifier('darwin','/synthetic/Current.app/Contents/MacOS/open-field-engineer',true,run).verifyApplication('/synthetic/Staged.app',{...policy,targetPath:'native/darwin-arm64.zip',delivery:'archive'},AbortSignal.timeout(1000));
    expect(run.mock.calls.some(([executable,args])=>executable==='/usr/sbin/spctl'&&args.includes('execute'))).toBe(true);
    run.mockImplementation(async(_executable,args)=>({code:0,stdout:'',stderr:args.includes('--display')?'Identifier=org.example.otherapp\nTeamIdentifier=ABCDE12345\n':''}));
    await expect(new PlatformUpdateVerifier('darwin','/synthetic/Current.app/Contents/MacOS/open-field-engineer',true,run).verifyApplication('/synthetic/Staged.app',{...policy,targetPath:'native/darwin-arm64.zip',delivery:'archive'},AbortSignal.timeout(1000))).rejects.toMatchObject({code:'OFE_UPDATE_APP_SIGNATURE'});
  });
  it('permits explicit TUF-only preview development policy without disabling or weakening ordinary OS policy',async()=>{
    const run=vi.fn<VerificationCommand>(),development:UpdatePolicy={...policy,targetPath:'native/darwin-arm64.zip',delivery:'archive',channel:'preview',unsignedDevelopment:true,signer:{kind:'tuf'}};
    const verifier=new PlatformUpdateVerifier('darwin','/synthetic/Development.app/Contents/MacOS/open-field-engineer',true,run);
    await verifier.verifyCurrent(development,AbortSignal.timeout(1000));await verifier.verifyApplication('/synthetic/Preview.app',development,AbortSignal.timeout(1000));expect(run).not.toHaveBeenCalled();
    await expect(verifier.verifyCurrent({...development,unsignedDevelopment:undefined,channel:'stable'},AbortSignal.timeout(1000))).rejects.toThrow();
    expect(run.mock.calls.every(([,args])=>!args.includes('--master-disable')&&!args.includes('--disable'))).toBe(true);
  });
  it('blocks another application holder without killing it and permits only explicitly owned process IDs',async()=>{
    const directory=await mkdtemp(join(tmpdir(),'ofe-update-process-check-'));
    try{
      const run=vi.fn<VerificationCommand>().mockResolvedValue({code:1,stdout:'p123\nfcwd\nf10\np456\nftxt\n',stderr:''});
      const verifier=new PlatformUpdateVerifier('darwin','/synthetic/Current.app/Contents/MacOS/open-field-engineer',true,run);
      await expect(verifier.ensureUnused(directory,[123],AbortSignal.timeout(1000))).rejects.toMatchObject({code:'OFE_UPDATE_BUSY'});
      await verifier.ensureUnused(directory,[123,456],AbortSignal.timeout(1000));expect(run.mock.calls[0]?.[0]).toBe('/usr/sbin/lsof');
      expect(run.mock.calls[0]?.[1]).toContain(directory);expect(run.mock.calls.some(([executable])=>executable.includes('kill'))).toBe(false);
    }finally{await rm(directory,{recursive:true,force:true});}
  });
  it.skipIf(process.platform!=='darwin')('checks an actual owned open file with the real fixed macOS lsof adapter',async()=>{
    const directory=await mkdtemp(join(tmpdir(),'ofe-update-real-holder-')),handle=await open(join(directory,'synthetic-open-file'),'wx',0o600);
    try{
      const verifier=new PlatformUpdateVerifier('darwin','/synthetic/Current.app/Contents/MacOS/open-field-engineer',true);
      await verifier.ensureUnused(directory,[process.pid],AbortSignal.timeout(5000));
      await expect(verifier.ensureUnused(directory,[],AbortSignal.timeout(5000))).rejects.toMatchObject({code:'OFE_UPDATE_BUSY'});
    }finally{await handle.close();await rm(directory,{recursive:true,force:true});}
  });
});
