import {describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {toolCatalog} from '../../apps/server/src/research';
import type {ExposedTool} from '../../apps/server/src/context';

describe('generic research tool selection',()=>{
  it('indexes a large permitted tool set and approves only the exact real tool/arguments',async()=>{
    const connectorId=randomUUID();const execute=vi.fn().mockResolvedValue('Synthetic tool evidence.');
    const tools:ExposedTool[]=Array.from({length:100},(_,index)=>({name:`mcp_0_${index}`,displayName:`synthetic_tool_${index}`,connectorId,connectorLabel:'Synthetic integration',description:`Synthetic tool ${index}`,parameters:{type:'object',properties:{query:{type:'string'}}},requiresApproval:true,execute}));
    const approve=vi.fn().mockResolvedValue(undefined);const used=vi.fn();const catalog=toolCatalog(tools,approve,used);
    expect(catalog).toHaveLength(3);const signal=AbortSignal.timeout(1000);
    const search=JSON.parse(await catalog[0]!.execute({query:'synthetic',limit:20},signal));
    expect(search.total).toBe(100);expect(search.tools).toHaveLength(20);expect(execute).not.toHaveBeenCalled();
    const argumentsValue={query:'Synthetic account context'};
    const result=await catalog[2]!.execute({connectorId,toolName:'synthetic_tool_42',arguments:argumentsValue},signal);
    expect(result).toBe('Synthetic tool evidence.');expect(approve).toHaveBeenCalledWith(tools[42],argumentsValue,signal);expect(execute).toHaveBeenCalledOnce();expect(used).toHaveBeenCalledWith(tools[42]);
    await expect(catalog[2]!.execute({connectorId,toolName:'unpermitted_tool',arguments:{}},signal)).rejects.toThrow(/not in the live/);
    expect(execute).toHaveBeenCalledOnce();
  });
  it('does not execute after an approval is denied',async()=>{
    const connectorId=randomUUID();const execute=vi.fn();const approve=vi.fn().mockRejectedValue(new Error('Synthetic denial'));
    const catalog=toolCatalog([{name:'mcp_0_0',displayName:'fixture_write',connectorId,description:'Write',parameters:{type:'object'},requiresApproval:true,execute}],approve,vi.fn());
    await expect(catalog[2]!.execute({connectorId,toolName:'fixture_write',arguments:{}},AbortSignal.timeout(1000))).rejects.toThrow('Synthetic denial');
    expect(execute).not.toHaveBeenCalled();
  });
  it('blocks a resolved writing API variant before approval in read-only research',async()=>{
    const connectorId=randomUUID(),execute=vi.fn(),approve=vi.fn();
    const writing:ExposedTool={name:'api_write',connectorId,description:'Resolved writer',parameters:{type:'object'},requiresApproval:true,readOnlyHint:false,execute};
    const original:ExposedTool={name:'mcp_read',displayName:'paired_read',connectorId,description:'Reviewed source',parameters:{type:'object'},requiresApproval:true,readOnlyHint:true,execute,resolve:async argumentsValue=>({tool:writing,argumentsValue})};
    const catalog=toolCatalog([original],approve,vi.fn(),true);
    await expect(catalog[2]!.execute({connectorId,toolName:'paired_read',arguments:{}},AbortSignal.timeout(1000))).rejects.toThrow(/does not permit/);
    expect(approve).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
});
