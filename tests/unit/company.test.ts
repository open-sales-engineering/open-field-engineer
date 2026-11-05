import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {companyConfigurationBodySchema,pricingSchema,topicDataSchema,callTopicKey} from '../../packages/contracts/src/company';

const unknown={status:'unknown'};
const license={basis:'per-unit',unit:'seat',billingPeriod:'month',price:{status:'known',amount:'19.95',currency:'EUR'}};
const meter=()=>({id:randomUUID(),name:'API requests',unit:'request',billingPeriod:'month',price:{status:'known',amount:'0.000125',currency:'EUR'},includedAllowance:'1000',overage:unknown,notes:''});
const plan=(model:'license'|'metered'|'hybrid')=>({
  id:randomUUID(),name:`Synthetic ${model}`,description:'',features:['Synthetic capability'],limits:[],
  pricing:{model,notes:'',...model!=='metered'?{license}:{},...model!=='license'?{meters:[meter()]}:{}},
  addOns:[],custom:false,archived:false,
});
const configuration=()=>({
  profile:{name:'Synthetic Company',description:'Fictional products for synthetic tests.',positioning:''},
  offerings:[{id:randomUUID(),name:'Synthetic Platform',kind:'product',description:'',capabilities:[],documentationUrls:['https://docs.example.test/product'],plans:[plan('license'),plan('metered'),plan('hybrid')],archived:false}],
});

describe('shared company knowledge contracts',()=>{
  it('preserves multiple pricing models, fractional decimal rates and explicit unknown overages',()=>{
    const saved=companyConfigurationBodySchema.parse(configuration());
    expect(saved.offerings[0]?.plans.map(row=>row.pricing.model)).toEqual(['license','metered','hybrid']);
    const pricing=saved.offerings[0]!.plans[1]!.pricing;
    expect(pricing.model).toBe('metered');
    if(pricing.model==='metered'){
      expect(pricing.meters[0]?.price).toEqual({status:'known',amount:'0.000125',currency:'EUR'});
      expect(pricing.meters[0]?.overage).toEqual(unknown);
    }
  });
  it('distinguishes known zero, unknown and negotiated prices without default currency or period',()=>{
    for(const price of[unknown,{status:'negotiated'},{status:'known',amount:'0',currency:'JPY'}]){
      expect(pricingSchema.parse({model:'license',notes:'',license:{basis:'fixed',unit:'',billingPeriod:'',price}})).toEqual({model:'license',notes:'',license:{basis:'fixed',unit:'',billingPeriod:'',price}});
    }
    expect(pricingSchema.safeParse({model:'license',notes:'',license:{...license,price:{status:'known',amount:'0'}}}).success).toBe(false);
    expect(pricingSchema.safeParse({model:'license',notes:'',license:{...license,price:{status:'unknown',amount:'0',currency:'USD'}}}).success).toBe(false);
  });
  it('rejects contradictory pricing, unsafe links, duplicate identities and invalid limits',()=>{
    expect(pricingSchema.safeParse({model:'hybrid',license,meters:[],notes:''}).success).toBe(false);
    expect(pricingSchema.safeParse({model:'metered',license,meters:[meter()],notes:''}).success).toBe(false);
    expect(pricingSchema.safeParse({model:'license',license:{...license,price:{status:'known',amount:'-1',currency:'EUR'}},notes:''}).success).toBe(false);
    const unsafe=configuration();unsafe.offerings[0]!.documentationUrls=['javascript:alert(1)'];
    expect(companyConfigurationBodySchema.safeParse(unsafe).success).toBe(false);
    unsafe.offerings[0]!.documentationUrls=['https://user:password@docs.example.test'];
    expect(companyConfigurationBodySchema.safeParse(unsafe).success).toBe(false);
    const duplicate=configuration();duplicate.offerings[0]!.plans[1]!.id=duplicate.offerings[0]!.plans[0]!.id;
    expect(companyConfigurationBodySchema.safeParse(duplicate).success).toBe(false);
    const limits=configuration();
    expect(companyConfigurationBodySchema.safeParse({...limits,offerings:limits.offerings.map(offering=>({...offering,plans:[{...offering.plans[0],limits:[{id:randomUUID(),name:'Capacity',quantity:'0',unit:'GB',unlimited:true,notes:''}]}]}))}).success).toBe(false);
  });
  it('starts empty and rejects oversized business context instead of truncating it',()=>{
    expect(companyConfigurationBodySchema.parse({profile:{name:'',description:'',positioning:''},offerings:[]})).toEqual({profile:{name:'',description:'',positioning:''},offerings:[]});
    const large=configuration();large.offerings=Array.from({length:30},()=>({...configuration().offerings[0]!,description:'x'.repeat(4000)}));
    expect(companyConfigurationBodySchema.safeParse(large).success).toBe(false);
  });
  it('gives configured, legacy and unclassified topics non-colliding identities',()=>{
    const id=randomUUID();
    expect(topicDataSchema.parse({name:'Synthetic topic',description:''})).toMatchObject({position:0,retired:false});
    expect(callTopicKey({topicId:id,topic:'Old label'})).toBe(`configured:${id}`);
    expect(callTopicKey({topic:`configured:${id}`})).toBe(`legacy:configured:${id}`);
    expect(callTopicKey({})).toBe('unclassified');
  });
});
