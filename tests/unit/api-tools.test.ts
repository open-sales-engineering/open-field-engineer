import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {apiOperationSchema,connectorConfigSchema} from '@ofe/contracts';
import {apiCatalog} from '../../apps/server/src/api-catalog';
import {apiRequest,validateApiOperation} from '../../apps/server/src/api-tools';

const config=()=>connectorConfigSchema.parse({id:randomUUID(),label:'Synthetic API',kind:'api',url:'https://api.example.test/v1',keyMode:'none',authMode:'none',enabled:false,allowedTools:[],api:{service:'generic',authentication:'none',operations:[{
  name:'lookup_record',description:'Read a synthetic record.',method:'GET',path:'/records/{id}',readOnly:true,
  inputSchema:{type:'object',properties:{id:{type:'string'},query:{type:'string'}},required:['id'],additionalProperties:false},
  bindings:[{argument:'id',location:'path',key:'id'},{argument:'query',location:'query',key:'q'}],
}]}});
describe('reviewed JSON REST operation contracts',()=>{
  it('builds origin-bound, encoded paths and query parameters from reviewed bindings',()=>{
    const source=config();const operation=apiCatalog(source)[0]!;
    expect(validateApiOperation(operation)({id:'record 1',query:'a&admin=true'}).valid).toBe(true);
    expect(apiRequest(source,operation,{id:'record 1',query:'a&admin=true'})).toEqual({method:'GET',url:'https://api.example.test/v1/records/record%201?q=a%26admin%3Dtrue'});
    expect(()=>apiRequest(source,operation,{id:'..'})).toThrow(/dot segments/);
    expect(()=>apiRequest(source,operation,{id:'other/record'})).toThrow(/path separators/);
  });
  it('binds nested JSON values without string interpolation or prototype assignment',()=>{
    const operation=apiOperationSchema.parse({name:'lookup',description:'Synthetic JSON search.',method:'POST',path:'/search',readOnly:true,inputSchema:{type:'object',properties:{name:{type:'string'}},required:['name'],additionalProperties:false},bindings:[{argument:'name',location:'body',key:'filters.0.value'}],body:{filters:[{value:null}]}});
    expect(apiRequest(config(),operation,{name:'" or anything'}).body).toEqual({filters:[{value:'" or anything'}]});
    expect(()=>apiRequest(config(),{...operation,bindings:[{argument:'name',location:'body',key:'__proto__.value'}]},{name:'unsafe'})).toThrow(/prototype/);
  });
  it('rejects invalid schemas, unbound fields and incomplete request paths',()=>{
    const operation=apiCatalog(config())[0]!;
    expect(()=>validateApiOperation({...operation,inputSchema:{type:'object'}})).toThrow(/additionalProperties/);
    expect(()=>validateApiOperation({...operation,bindings:[]})).toThrow(/Every declared/);
    expect(()=>apiRequest(config(),operation,{})).toThrow(/missing/);
  });
  it('provides native API catalogs without seeding a tenant or repository',()=>{
    const source=config();
    expect(apiCatalog({...source,api:{service:'zendesk',authentication:'bearer'}}).some(operation=>operation.name==='list_organization_tickets'&&operation.readOnly)).toBe(true);
    expect(apiCatalog({...source,api:{service:'slack',authentication:'bearer'}}).some(operation=>operation.name==='post_message'&&!operation.readOnly)).toBe(true);
    expect(()=>apiCatalog({...source,api:{service:'github',authentication:'bearer'}})).toThrow(/repository/);
    expect(apiCatalog({...source,repository:'example-owner/example-repository',api:{service:'github',authentication:'bearer'}}).every(operation=>operation.path.startsWith('/repos/example-owner/example-repository/'))).toBe(true);
  });
  it('requires explicit API definitions and rejects unsafe authentication headers',()=>{
    const source=config();
    expect(connectorConfigSchema.safeParse({...source,api:{service:'generic',authentication:'none'}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...source,api:{service:'slack',authentication:'header',headerName:'Host'}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...source,apiAlternatives:{lookup:{connectorId:source.id,toolName:'lookup',argumentMap:{}}}}).success).toBe(false);
  });
});
