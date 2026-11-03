import {describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {CfpWorkflow,validateCfpRequest} from '../../apps/server/src/cfp';
import type {ExposedTool} from '../../apps/server/src/context';

const request=()=>({runId:randomUUID(),threadId:randomUUID(),providerId:randomUUID(),workflow:'cfp-research' as const,prompt:'Find synthetic CFPs.',connectorIds:[randomUUID()],cfp:{topics:'Synthetic platform engineering',background:'Synthetic speaker background.',region:'Remote',formats:'Talks'}});
const quote='Synthetic Cloud Forum welcomes platform talks. Applications close 2027-01-31.';
const url='https://events.example.test/cloud/cfp';
const finding={eventName:'Synthetic Cloud Forum',cfpUrl:url,deadlineText:'2027-01-31',relevance:'Matches the supplied topic.',pitchIdea:'A proposed synthetic platform talk.',sourceQuote:quote};
function source(content=`${quote} Apply at ${url}`):ExposedTool{
  return{name:'fixture_read',description:'Read synthetic CFP evidence.',parameters:{type:'object'},requiresApproval:true,readOnlyHint:true,execute:vi.fn().mockResolvedValue(content)};
}
describe('source-backed CFP research',()=>{
  it('only exposes declared read tools and validates observed links, quotes and deadlines',async()=>{
    const workflow=new CfpWorkflow(request());const read=source();
    const tools=workflow.tools([read,{...read,name:'fixture_write',readOnlyHint:false}]);
    expect(tools.map((tool)=>tool.name)).toEqual(['fixture_read']);
    await tools[0]!.execute({},AbortSignal.timeout(1000));
    const report=workflow.report(JSON.stringify({findings:[finding],coverage:'One synthetic source was checked.'}));
    expect(report).toContain(`[Open observed CFP source](${url})`);expect(report).toContain(quote);expect(report).toContain('Nothing was submitted.');
  });
  it.each([
    {...finding,cfpUrl:'https://invented.example.test/cfp'},
    {...finding,eventName:'Invented event'},
    {...finding,deadlineText:'2027-03-31'},
    {...finding,sourceQuote:'An invented quotation that never appeared in the approved result.'},
  ])('rejects unsupported event metadata instead of saving plausible suggestions',async(finding)=>{
    const workflow=new CfpWorkflow(request());await workflow.tools([source()])[0]!.execute({},AbortSignal.timeout(1000));
    expect(()=>workflow.report(JSON.stringify({findings:[finding],coverage:'Synthetic coverage.'}))).toThrow(/not supported/);
  });
  it('decodes structured source text but requires a completed real source read',async()=>{
    const workflow=new CfpWorkflow(request());
    expect(()=>workflow.report(JSON.stringify({findings:[],coverage:'Nothing checked.'}))).toThrow(/No approved source read/);
    const tool=source(JSON.stringify({records:[{url,content:quote}]}));
    await workflow.tools([tool])[0]!.execute({},AbortSignal.timeout(1000));
    expect(workflow.report(JSON.stringify({findings:[finding],coverage:'One structured result.'}))).toContain('Synthetic Cloud Forum');
  });
  it('rejects customer-bound scope, missing integrations and write-only tool sets',()=>{
    expect(()=>validateCfpRequest({...request(),accountId:randomUUID()})).toThrow(/not customer/);
    expect(()=>validateCfpRequest({...request(),connectorIds:[]})).toThrow(/select at least one/);
    const workflow=new CfpWorkflow(request());
    expect(()=>workflow.tools([{...source(),readOnlyHint:false}])).toThrow(/declared read-only/);
  });
});
