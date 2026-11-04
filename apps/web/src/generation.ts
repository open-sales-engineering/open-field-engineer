import type {RunRequest,Result} from '@ofe/contracts';
import {generationSourcesSchema} from '@ofe/contracts/domain';

export type GenerationChoice=Omit<NonNullable<RunRequest['generationSources']>,'sharedContextConfirmed'>&{sharedContextConfirmed:boolean};
export const initialGenerationChoice=():GenerationChoice=>({profiles:[],recordings:[],incidents:[],lookbackDays:14,allowPartial:false,sharedContextConfirmed:false});
export function generationRequest(choice:GenerationChoice):Result<RunRequest['generationSources']>{
  if(!choice.profiles.length&&!choice.recordings.length&&!choice.incidents.length)return{ok:true,value:undefined};
  const parsed=generationSourcesSchema.safeParse(choice);
  return parsed.success?{ok:true,value:parsed.data}:{ok:false,error:{code:'OFE_GENERATION_SCOPE',message:'Confirm this exact shared-context selection and use valid source budgets before drafting.'}};
}
