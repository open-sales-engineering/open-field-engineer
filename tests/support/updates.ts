import {createServer} from 'node:http';
import {generateKeyPairSync} from 'node:crypto';
import {createNativeUpdateRoot,createNativeUpdateRepository,nativeUpdateTarget,updateSigner,sha256,type UpdateRoles} from '../../scripts/lib/native-update-metadata';
import type {UpdatePolicy} from '@ofe/contracts/domain';
import type {Metadata,Root} from '@tufjs/models';

export function updateRoles():UpdateRoles{const keys=()=>[updateSigner(generateKeyPairSync('ed25519').privateKey)];return{root:keys(),targets:keys(),snapshot:keys(),timestamp:keys()};}
export async function updateFixture(){
  const keys=updateRoles(),future=(days:number)=>new Date(Date.now()+days*86400_000).toISOString();
  const root=createNativeUpdateRoot(keys,future(365)),path='native/darwin-arm64.dmg',artifact=Buffer.from('Synthetic native installer bytes; never executable.');
  const custom={appVersion:'0.2.1',channel:'stable' as const,platform:'darwin' as const,arch:'arm64' as const,appId:'org.opensalesengineering.fieldengineer' as const};
  let repo=createNativeUpdateRepository({root,keys,targets:[nativeUpdateTarget(path,artifact,custom)],versions:{targets:1,snapshot:1,timestamp:1},expires:{targets:future(7),snapshot:future(2),timestamp:future(1)}});
  const roots=new Map<number,Buffer>([[1,Buffer.from(JSON.stringify(root.toJSON()))]]),overrides=new Map<string,{status:number;body:Buffer}>();
  const requests:{path:string;headers:Record<string,string|string[]|undefined>}[]=[];
  let bytes:Buffer=artifact,delay=0;
  const server=createServer((request,response)=>{
    const url=new URL(request.url??'/','http://127.0.0.1');requests.push({path:url.pathname,headers:request.headers});
    const override=overrides.get(url.pathname);if(override){response.writeHead(override.status,{'Content-Type':'application/json'});response.end(override.body);return;}
    const rootVersion=url.pathname.match(/^\/metadata\/(\d+)\.root\.json$/)?.[1],rootBytes=rootVersion?roots.get(Number(rootVersion)):undefined;
    const metadata=url.pathname.startsWith('/metadata/')?repo.files.get(url.pathname.slice('/metadata/'.length)):undefined;
    const targetPath=`/targets/native/${repo.targets.signed.targets[path]?.hashes.sha256}.darwin-arm64.dmg`;
    const body=rootBytes??metadata??(url.pathname===targetPath?bytes:undefined);
    const send=()=>{response.writeHead(body?200:404,{'Content-Type':'application/octet-stream'});response.end(body??'');};
    if(delay){const timer=setTimeout(send,delay);response.once('close',()=>clearTimeout(timer));}else send();
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const address=server.address();if(!address||typeof address==='string')throw new Error('Synthetic update server did not bind.');
  const origin=`http://127.0.0.1:${address.port}`,bootstrap=Buffer.from(JSON.stringify(root.toJSON()));
  const policy:UpdatePolicy={format:'open-field-engineer-tuf',schemaVersion:1,metadataUrl:`${origin}/metadata`,targetsUrl:`${origin}/targets`,targetPath:path,bootstrapSha256:sha256(bootstrap),platform:'darwin',arch:'arm64',channel:'stable',appId:'org.opensalesengineering.fieldengineer',signer:{kind:'apple',teamId:'ABCDE12345'}};
  return{
    origin,keys,root,bootstrap,policy,path,artifact,custom,requests,roots,overrides,future,
    get repo(){return repo;},
    publish(version:number,appVersion='0.2.1',trusted:Metadata<Root>=root,signers:UpdateRoles=keys){repo=createNativeUpdateRepository({root:trusted,keys:signers,targets:[nativeUpdateTarget(path,artifact,{...custom,appVersion})],versions:{targets:version,snapshot:version,timestamp:version},expires:{targets:future(7),snapshot:future(2),timestamp:future(1)}});},
    setBytes(value:Buffer){bytes=value;},setDelay(value:number){delay=value;},
    async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));},
  };
}
