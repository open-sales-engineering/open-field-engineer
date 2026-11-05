import { createServer } from 'node:http';
import { z } from 'zod';

export async function mcpFixture(options:{includeCrm?:boolean}={}) {
  let executions = 0;
  let transportRequests=0;let unavailable=false;
  let delay = 0;
  let modelReply:string|undefined;
  let sourcePlanReply:string|undefined;
  let reasoningBehavior:'supported'|'ignored'|'no-telemetry'|'wrong-telemetry'|'contradictory-zero'|'unrelated-rejection'|undefined;
  let readDescription='Read synthetic evidence.';
  let toolReply='Synthetic MCP source evidence.';
  const modelRequests: unknown[] = [];
  const toolRequests: unknown[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      if (request.url === '/v1/models') {
        response.setHeader('Content-Type','application/json'); response.end(JSON.stringify({data:[{id:'fixture-model'}]})); return;
      }
      if (request.method !== 'POST') { response.statusCode=405; response.end(); return; }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      response.setHeader('Content-Type','application/json');
      if (request.url === '/v1/chat/completions') {
        modelRequests.push(body);
        const parsed = z.object({
          messages:z.array(z.object({role:z.string()}).passthrough()),
          tools:z.array(z.object({function:z.object({name:z.string()})})).optional(),
        }).parse(body);
        const planning=parsed.messages.some(message=>message.role==='system'&&typeof message.content==='string'&&message.content.startsWith('Choose relevant external integrations for this one field-engineering request.'));
        if(planning){const send=()=>response.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:sourcePlanReply??JSON.stringify({selected:[],coverage:'Synthetic semantic fixture selected local evidence only; external facts were not acquired.'})}}]}));if(delay){const timer=setTimeout(send,delay);response.once('close',()=>clearTimeout(timer));}else send();return;}
        const effort=z.object({reasoning_effort:z.string().optional()}).parse(body).reasoning_effort;
        if(effort==='ofe_invalid_reasoning_probe_value'&&reasoningBehavior&&reasoningBehavior!=='ignored'){
          response.statusCode=400;response.end(JSON.stringify({error:{param:reasoningBehavior==='unrelated-rejection'?'model':'reasoning_effort',message:reasoningBehavior==='unrelated-rejection'?'Synthetic unrelated model error.':'Invalid reasoning_effort enum value: ofe_invalid_reasoning_probe_value.'}}));return;
        }
        const external = parsed.tools?.find((tool) => tool.function.name.startsWith('mcp_')||tool.function.name.startsWith('api_'));
        const send = () => response.end(JSON.stringify({...((reasoningBehavior==='supported'||reasoningBehavior==='wrong-telemetry'||reasoningBehavior==='contradictory-zero')&&effort?{usage:{completion_tokens_details:{reasoning_tokens:effort==='none'&&reasoningBehavior!=='wrong-telemetry'?0:12}}}:{}),choices:[{
          finish_reason:external && !parsed.messages.some((message) => message.role==='tool') ? 'tool_calls':'stop',
          message:external && !parsed.messages.some((message) => message.role==='tool') ? {
            content:null,tool_calls:[{id:'fixture-call',type:'function',function:{name:external.function.name,arguments:'{"query":"synthetic"}'}}],
          } : {content:modelReply??'Synthetic completed evaluation with reviewed source evidence.',...(reasoningBehavior==='contradictory-zero'?{reasoning_content:'Synthetic contradictory native reasoning content.'}:{})},
        }]}));
        if (delay) { const timer=setTimeout(send,delay); response.once('close',()=>clearTimeout(timer)); } else send();
        return;
      }
      if (request.url === '/mcp') {
        transportRequests++;
        if(unavailable){response.statusCode=503;response.end(JSON.stringify({error:'Synthetic MCP unavailable'}));return;}
        const rpc = z.object({id:z.union([z.number(),z.string()]).optional(),method:z.string(),params:z.record(z.string(),z.unknown()).optional()}).parse(body);
        if (rpc.id === undefined) { response.statusCode=204; response.end(); return; }
        let result: unknown;
        if (rpc.method==='initialize') result={protocolVersion:rpc.params?.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'synthetic-mcp',version:'1.0.0'}};
        else if (rpc.method==='tools/list') result={tools:[
          {name:'fixture_read',description:readDescription,inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query']},annotations:{readOnlyHint:true}},
          {name:'fixture_write',description:'Write synthetic state.',inputSchema:{type:'object',properties:{}},annotations:{destructiveHint:true}},
          ...(options.includeCrm?[{name:'fixture_crm',description:'Look up synthetic CRM accounts.',inputSchema:{type:'object',properties:{accountName:{type:'string'}},required:['accountName']},annotations:{readOnlyHint:true}}]:[]),
        ]};
        else if (rpc.method==='tools/call') {
          executions++;
          toolRequests.push(rpc.params);
          result=rpc.params?.name==='fixture_crm'?{
            content:[{type:'text',text:'Observed synthetic CRM result.'}],
            structuredContent:{records:[{id:'crm-fixture-1',name:'Synthetic CRM account',annualRevenue:4242,currency:'EUR',website:'https://example.test',url:'https://crm.example.test/accounts/crm-fixture-1'}]},
          }:{content:[{type:'text',text:toolReply}]};
        }
        else { response.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,error:{code:-32601,message:'Unsupported fixture method'}})); return; }
        response.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result}));
        return;
      }
      response.statusCode=404; response.end();
    })().catch(() => { response.statusCode=500; response.end(); });
  });
  await new Promise<void>((resolve,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  const address=server.address(); if(!address || typeof address==='string') throw new Error('Fixture port missing');
  return {
    url:`http://127.0.0.1:${address.port}`,
    get executions(){return executions;},
    get transportRequests(){return transportRequests;},
    setUnavailable(value:boolean){unavailable=value;},
    modelRequests,
    toolRequests,
    setDelay(value:number){delay=value;},
    setModelReply(value:string|undefined){modelReply=value;},
    setSourcePlanReply(value:string|undefined){sourcePlanReply=value;},
    setReasoningBehavior(value:typeof reasoningBehavior){reasoningBehavior=value;},
    setReadDescription(value:string){readDescription=value;},
    setToolReply(value:string){toolReply=value;},
    async close(){server.closeAllConnections();await new Promise<void>((resolve)=>server.close(()=>resolve()));},
  };
}
