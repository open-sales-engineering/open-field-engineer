import {describe,expect,it,vi} from 'vitest';
import {PlatformUpdateVerifier,type VerificationCommand} from '../../apps/desktop/src/update-platform';
import type {UpdatePolicy} from '@ofe/contracts/domain';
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
});
