import {randomUUID} from 'node:crypto';
import type {CompanyConfiguration,OfferingPlan,Pricing} from '../../packages/contracts/src/company';

export function syntheticCompany():CompanyConfiguration{
  const license={basis:'per-unit' as const,unit:'seat',billingPeriod:'month',price:{status:'known' as const,amount:'19.95',currency:'EUR'}};
  const meter=()=>({id:randomUUID(),name:'API requests',unit:'request',billingPeriod:'month',price:{status:'known' as const,amount:'0.000125',currency:'EUR'},includedAllowance:'1000',overage:{status:'unknown' as const},notes:'Overage price is not specified.'});
  const plan=(name:string,pricing:Pricing):OfferingPlan=>({
    id:randomUUID(),name,description:'Fictional test plan.',features:['Synthetic export capability'],
    limits:[{id:randomUUID(),name:'Projects',quantity:'5',unit:'project',unlimited:false,notes:''}],
    pricing,addOns:[],custom:false,archived:false,
  });
  return{
    profile:{name:'Synthetic Company',description:'Fictional services for test fixtures.',positioning:'Separate licenses from consumption.'},
    offerings:[{
      id:randomUUID(),name:'Synthetic Platform',kind:'product',description:'Fictional platform.',capabilities:['Synthetic export capability'],documentationUrls:['https://docs.example.test/platform'],archived:false,
      plans:[plan('Licensed',{model:'license',license,notes:''}),plan('Consumption',{model:'metered',meters:[meter()],notes:''}),plan('Hybrid',{model:'hybrid',license,meters:[meter()],notes:'A license plus separately metered consumption.'})],
    }],
  };
}
