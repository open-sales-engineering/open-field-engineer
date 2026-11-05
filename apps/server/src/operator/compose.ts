import {join} from 'node:path';
import type {OperatorConfig} from './config.js';

export interface ProtectedImages{postgresImage:string;serverImage:string;}
export function protectedCompose(config:OperatorConfig,generation:string,publicDirectory:string,images:ProtectedImages,installationId:string,quarantine=false){
  const bind=(source:string,target:string,readOnly=false)=>({type:'bind',source,target,read_only:readOnly,bind:{create_host_path:false}});
  const labels={'org.openfieldengineer.installation':installationId};
  const base={restart:'no',pull_policy:'never',read_only:true,cap_drop:['ALL'],security_opt:['no-new-privileges:true'],logging:{driver:'none'},ulimits:{core:{soft:0,hard:0}},labels};
  const postgres={
    ...base,image:images.postgresImage,user:'999:999',stop_grace_period:'90s',
    command:['postgres','-c','logging_collector=on','-c','log_destination=stderr','-c','log_directory=log','-c','log_filename=postgresql-%Y-%m-%d.log','-c','log_min_error_statement=panic','-c','log_parameter_max_length_on_error=0','-c','log_statement=none','-c','archive_mode=off'],
    environment:{POSTGRES_USER:'ofe',POSTGRES_DB:'ofe',POSTGRES_PASSWORD_FILE:'/run/secrets/postgres-password',PGDATA:'/var/lib/postgresql/18/docker'},
    volumes:[bind(join(generation,'postgres'),'/var/lib/postgresql'),bind(join(generation,'secrets/postgres-password'),'/run/secrets/postgres-password',true)],
    tmpfs:['/tmp:rw,noexec,nosuid,nodev,size=67108864','/var/run/postgresql:rw,noexec,nosuid,nodev,uid=999,gid=999,mode=0775'],
    healthcheck:{test:['CMD','pg_isready','-U','ofe','-d','ofe'],interval:'3s',timeout:'3s',retries:30},
    ...(quarantine?{network_mode:'none'}:{networks:['database']}),
  };
  if(quarantine)return{services:{postgres}};
  const migrate={
    ...base,image:images.serverImage,user:'1000:1000',command:['node','apps/server/dist/migrate.js'],
    environment:{NODE_ENV:'production',OFE_SERVER_CONFIG_FILE:'/run/secrets/migration.json'},
    volumes:[bind(join(generation,'secrets/migration.json'),'/run/secrets/migration.json',true)],
    networks:['database'],tmpfs:['/tmp:rw,noexec,nosuid,nodev,size=67108864'],
    depends_on:{postgres:{condition:'service_healthy'}},
  };
  const server={
    ...base,image:images.serverImage,user:'1000:1000',stop_grace_period:'120s',
    command:['node','apps/server/dist/index.js'],
    environment:{NODE_ENV:'production',OFE_SERVER_CONFIG_FILE:'/run/secrets/runtime.json'},
    volumes:[bind(join(generation,'business'),'/data'),bind(join(generation,'secrets/runtime.json'),'/run/secrets/runtime.json',true),bind(publicDirectory,'/run/ofe',true)],
    networks:['database','egress'],tmpfs:['/tmp:rw,noexec,nosuid,nodev,size=134217728'],
    ports:[`127.0.0.1:${config.webPort}:4310`],
    depends_on:{migrate:{condition:'service_completed_successfully'}},
    healthcheck:{test:['CMD','node','-e',"fetch('http://127.0.0.1:4310/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],interval:'3s',timeout:'5s',retries:30},
  };
  return{services:{postgres,migrate,server},networks:{database:{internal:true},egress:{driver:'bridge'}}};
}
