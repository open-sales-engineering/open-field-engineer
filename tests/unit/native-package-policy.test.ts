import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {nativePackagePolicy,publicBootstrapSchema} from '../../scripts/lib/native-package-policy';
import {updateFixture} from '../support/updates';

describe('release packaging fails closed before any signing/notarization tool is invoked',()=>{
  let base:string,fixture:Awaited<ReturnType<typeof updateFixture>>,config:string;
  beforeEach(async()=>{
    base=await mkdtemp(join(tmpdir(),'ofe-native-package-policy-'));fixture=await updateFixture();const root=join(base,'root.json');await writeFile(root,fixture.bootstrap);config=join(base,'public-policy.json');
    await writeFile(config,JSON.stringify({policy:{...fixture.policy,metadataUrl:'https://updates.example.test/metadata',targetsUrl:'https://updates.example.test/targets'},bootstrapRootFile:root}));
  });
  afterEach(async()=>{await fixture.close();await rm(base,{recursive:true,force:true});});
  it('preserves explicit unsigned development packaging but never bundles release trust without enforced signing',async()=>{
    expect(await nativePackagePolicy({},'darwin','arm64')).toEqual({signed:false});
    await expect(nativePackagePolicy({OFE_UPDATE_POLICY_FILE:config},'darwin','arm64')).rejects.toThrow(/No unsigned fallback/);
    await expect(nativePackagePolicy({OFE_SIGNING_REQUIRED:'1',OFE_UPDATE_POLICY_FILE:config},'darwin','arm64')).rejects.toThrow(/pinned Developer ID/);
  });
  it('requires the pinned identity/keychain and disables packager continue-on-error while retaining hardened runtime',async()=>{
    const result=await nativePackagePolicy({OFE_SIGNING_REQUIRED:'1',OFE_UPDATE_POLICY_FILE:config,OFE_MAC_SIGN_IDENTITY:'Developer ID Application: Synthetic Publisher (ABCDE12345)',OFE_NOTARY_KEYCHAIN_PROFILE:'synthetic-existing-profile'},'darwin','arm64');
    expect(result.signed).toBe(true);if(result.signed){expect(result.signing.osxSign).toMatchObject({continueOnError:false,identityValidation:true,strictVerify:true});expect(result.signing.osxNotarize).toEqual({keychainProfile:'synthetic-existing-profile'});expect(result.policy).not.toHaveProperty('bootstrapRootFile');}
  });
  it('requires a separate explicit development-only opt-in for independently bootstrapped unsigned preview archives',async()=>{
    const root=join(base,'root.json');
    await writeFile(config,JSON.stringify({policy:{...fixture.policy,targetPath:'native/darwin-arm64.zip',metadataUrl:'https://updates.example.test/metadata',targetsUrl:'https://updates.example.test/targets',channel:'preview',delivery:'archive',unsignedDevelopment:true,signer:{kind:'tuf'}},bootstrapRootFile:root}));
    await expect(nativePackagePolicy({OFE_UPDATE_POLICY_FILE:config},'darwin','arm64')).rejects.toThrow(/No unsigned fallback/);
    const result=await nativePackagePolicy({OFE_DEVELOPMENT_UPDATES:'1',OFE_UPDATE_POLICY_FILE:config},'darwin','arm64');
    expect(result.signed).toBe(false);expect(result).toHaveProperty('policy.unsignedDevelopment',true);expect(result).toHaveProperty('rootBytes',fixture.bootstrap);
    await expect(nativePackagePolicy({OFE_SIGNING_REQUIRED:'1',OFE_DEVELOPMENT_UPDATES:'1',OFE_UPDATE_POLICY_FILE:config},'darwin','arm64')).rejects.toThrow(/production|combine/i);
  });
  it('refuses private or unrecognized bootstrap fields rather than distributing original secret-bearing bytes',()=>{
    const root=JSON.parse(fixture.bootstrap.toString());
    expect(publicBootstrapSchema.safeParse(root).success).toBe(true);
    expect(publicBootstrapSchema.safeParse({...root,privateKey:'Synthetic key material must not be bundled.'}).success).toBe(false);
    const id=Object.keys(root.signed.keys)[0]!;root.signed.keys[id].keyval.private='Synthetic accidental private seed';
    expect(publicBootstrapSchema.safeParse(root).success).toBe(false);
  });
});
