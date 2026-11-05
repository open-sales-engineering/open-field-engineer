import type {RunRequest,Result} from '@ofe/contracts';
import {returnSourcesSchema} from '@ofe/contracts/domain';

type Plan=NonNullable<NonNullable<RunRequest['daily']>['returnSources']>;
export type ReturnChoice=Omit<Plan,'confirmed'>&{confirmed:boolean};
export const initialReturnChoice=():ReturnChoice=>({workSources:[],releases:[],continueOnError:false,confirmed:false});
export function returnRequest(choice:ReturnChoice):Result<Plan|undefined>{
  if(!choice.workSources.length&&!choice.releases.length)return{ok:true,value:undefined};
  if(!choice.confirmed)return{ok:false,error:{code:'OFE_RETURN_SCOPE',message:'Confirm the exact selected live sources for this owner-private return review.'}};
  const parsed=returnSourcesSchema.safeParse(choice);
  return parsed.success?{ok:true,value:parsed.data}:{ok:false,error:{code:'OFE_RETURN_SCOPE',message:parsed.error.issues.map(issue=>issue.message).join(' ')}};
}
