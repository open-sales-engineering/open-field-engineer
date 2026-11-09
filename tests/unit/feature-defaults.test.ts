import {describe,expect,it} from 'vitest';
import {featureDefinitions,isFeatureEnabled,uiPreferencesSchema,viewKeys} from '@ofe/contracts/domain';

describe('graduated feature adoption and explicit experiments',()=>{
  it('preserves every existing destination as graduated and enabled without adopting future defaults',()=>{
    const settings=uiPreferencesSchema.parse({});
    expect(settings.enableAllFeatures).toBe(false);expect(settings.experimentalFeatures).toEqual([]);
    expect(Object.keys(featureDefinitions).sort()).toEqual([...viewKeys].sort());
    for(const id of viewKeys){
      expect(featureDefinitions[id].maturity).toBe('graduated');
      expect(isFeatureEnabled({id,...featureDefinitions[id]},settings)).toBe(true);
    }
  });
  it('automatically adopts a newly graduated feature only when requested',()=>{
    const feature={id:'accounts' as const,maturity:'graduated' as const,enabledByDefault:false};
    expect(isFeatureEnabled(feature,uiPreferencesSchema.parse({}))).toBe(false);
    expect(isFeatureEnabled(feature,uiPreferencesSchema.parse({enableAllFeatures:true}))).toBe(true);
  });
  it('never infers experimental consent from enable-all or a built-in enabled default',()=>{
    const feature={id:'accounts' as const,maturity:'experimental' as const,enabledByDefault:true};
    expect(isFeatureEnabled(feature,uiPreferencesSchema.parse({enableAllFeatures:true}))).toBe(false);
    const optedIn=uiPreferencesSchema.parse({enableAllFeatures:true,experimentalFeatures:['accounts']});
    expect(isFeatureEnabled(feature,optedIn)).toBe(true);
    expect(isFeatureEnabled({...feature,maturity:'graduated',enabledByDefault:false},{...optedIn,enableAllFeatures:false})).toBe(true);
    expect(uiPreferencesSchema.safeParse({experimentalFeatures:['unknown-feature']}).success).toBe(false);
  });
});
