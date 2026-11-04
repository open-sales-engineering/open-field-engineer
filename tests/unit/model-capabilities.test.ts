import {describe,expect,it,vi} from 'vitest';
import type {ProviderConfig} from '@ofe/contracts';
import {interpretModelMetadata} from '../../apps/server/src/model-capabilities';
import {requestCompletion,rejectsInvalidReasoning} from '../../apps/server/src/providers';

const config:ProviderConfig={id:'11111111-1111-4111-8111-111111111111',label:'Synthetic model',kind:'anthropic',baseUrl:'https://models.example.test/v1',model:'synthetic-model',keyMode:'stored'};
const observedAt='2026-01-05T12:00:00.000Z';
describe('native model metadata and reasoning protocol evidence',()=>{
  it('uses declared Anthropic thinking/effort levels and not model-name patterns',()=>{
    const current=interpretModelMetadata(config,{id:'synthetic-resolved-model',max_tokens:8192,capabilities:{thinking:{supported:true,types:{enabled:{supported:false},disabled:{supported:true},adaptive:{supported:true}}},effort:{supported:true,low:{supported:true},medium:{supported:false},high:{supported:true},xhigh:{supported:true},max:{supported:false}}}},observedAt);
    expect(current.outputTokenLimit).toBe(8192);expect(current.choices.map(choice=>`${choice.mode}:${choice.effort}`)).toEqual(['budget:none','adaptive:low','adaptive:high','adaptive:xhigh']);
    expect(interpretModelMetadata({...config,model:'name-that-implies-reasoning'},{id:'name-that-implies-reasoning'},observedAt).choices).toEqual([]);
  });
  it('keeps Gemini thinking support distinct from unknown per-level budget support',()=>{
    const current=interpretModelMetadata({...config,kind:'gemini'},{name:'models/synthetic-model',thinking:true,outputTokenLimit:8192},observedAt);expect(current.choices).toEqual([]);expect(current.outputTokenLimit).toBe(8192);expect(current.authoritative).toBe(false);
    expect(interpretModelMetadata({...config,kind:'gemini'},{name:'models/synthetic-model',thinking:false},observedAt).authoritative).toBe(true);
    expect(()=>interpretModelMetadata({...config,kind:'gemini'},{name:'models/a-different-model'},observedAt)).toThrow(/exact requested model/);
  });
  it('sends adaptive native effort without a fabricated manual budget and preserves native thinking replay',async()=>{
    const blocks=[{type:'thinking',thinking:'Synthetic opaque replay block.',signature:'synthetic-signature'},{type:'text',text:'115'}],http=vi.fn<typeof fetch>().mockResolvedValue(Response.json({stop_reason:'end_turn',content:blocks}));
    const reply=await requestCompletion({...config,reasoningMode:'adaptive',reasoningEffort:'xhigh'},'synthetic-key','Synthetic system',[{role:'user',text:'Synthetic probe'}],[],AbortSignal.timeout(1000),http);
    expect(JSON.parse(String(http.mock.calls[0]?.[1]?.body))).toMatchObject({thinking:{type:'adaptive'},output_config:{effort:'xhigh'}});expect(JSON.parse(String(http.mock.calls[0]?.[1]?.body)).thinking).not.toHaveProperty('budget_tokens');expect(reply.reasoningObserved).toBe(true);expect(reply.native).toEqual(blocks);
  });
  it.each(['openai','gemini']as const)('normalizes only actual %s reasoning telemetry, including explicit zero',async kind=>{
    const http=vi.fn<typeof fetch>().mockResolvedValue(Response.json(kind==='openai'?{usage:{completion_tokens_details:{reasoning_tokens:0}},choices:[{message:{content:'115'},finish_reason:'stop'}]}:{usageMetadata:{thoughtsTokenCount:0},candidates:[{finishReason:'STOP',content:{parts:[{text:'115'}]}}]}));
    const reply=await requestCompletion({...config,kind},'synthetic-key','Synthetic system',[{role:'user',text:'Synthetic probe'}],[],AbortSignal.timeout(1000),http);expect(reply.reasoningTokens).toBe(0);expect(reply.reasoningObserved).toBe(false);
  });
  it('does not treat unrelated invalid-request errors or accepted invalid values as parameter validation',async()=>{
    for(const[param,message,status]of[['model','Synthetic model is unavailable.',400],['reasoning_effort','Unsupported parameter: reasoning_effort.',400],['reasoning_effort','Accepted, not a validation error.',200]]as const){
      const http=vi.fn<typeof fetch>().mockResolvedValue(Response.json({error:{param,message}},{status}));
      expect(await rejectsInvalidReasoning({...config,kind:'openai',reasoningEffort:'low',reasoningMode:'native'},'synthetic-key',AbortSignal.timeout(1000),http)).toBe(false);
    }
  });
});
