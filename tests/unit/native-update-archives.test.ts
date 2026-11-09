import {describe,expect,it} from 'vitest';
import {updatePolicySchema,updateTargetSchema} from '@ofe/contracts/domain';

const archive={format:'zip' as const,root:'Open Field Engineer.app',executable:'Contents/MacOS/open-field-engineer'};
const policy={
  format:'open-field-engineer-tuf',schemaVersion:1,
  metadataUrl:'https://updates.example.test/metadata',targetsUrl:'https://updates.example.test/targets',
  targetPath:'native/darwin-arm64.zip',bootstrapSha256:'0'.repeat(64),platform:'darwin',arch:'arm64',
  channel:'stable',appId:'org.opensalesengineering.fieldengineer',signer:{kind:'apple',teamId:'ABCDE12345'},
};
describe('authenticated native archive delivery policy',()=>{
  it('binds an archive to the exact application/platform layout without weakening ordinary signing',()=>{
    expect(updatePolicySchema.parse({...policy,delivery:'archive'}).signer).toEqual(policy.signer);
    expect(updateTargetSchema.parse({appVersion:'0.3.0',channel:'stable',platform:'darwin',arch:'arm64',appId:policy.appId,archive}).archive).toEqual(archive);
    expect(()=>updateTargetSchema.parse({appVersion:'0.3.0',channel:'stable',platform:'darwin',arch:'arm64',appId:policy.appId,archive:{...archive,executable:'../../outside'}})).toThrow();
  });
  it('permits only explicitly designated preview archives to use independently bootstrapped unsigned development trust',()=>{
    const development={...policy,delivery:'archive',channel:'preview',unsignedDevelopment:true,signer:{kind:'tuf'}};
    expect(updatePolicySchema.parse(development).unsignedDevelopment).toBe(true);
    expect(()=>updatePolicySchema.parse({...development,channel:'stable'})).toThrow();
    expect(()=>updatePolicySchema.parse({...development,delivery:'installer'})).toThrow();
    expect(()=>updatePolicySchema.parse({...development,unsignedDevelopment:undefined})).toThrow();
    expect(()=>updatePolicySchema.parse({...policy,signer:{kind:'tuf'}})).toThrow();
  });
});
