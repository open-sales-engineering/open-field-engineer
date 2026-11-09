import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile,appendFile,lstat,rm} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';

const action=process.argv[2];
if(action==='--help'){console.log('Hosted release CI only: prepare | cleanup. Uses protected environment secrets, one owned temporary keychain/certificate set and a private recovery receipt. Never run on an operator laptop.');process.exit(0);}
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!/^\d+$/.test(process.env.GITHUB_RUN_ID??'')||!process.env.RUNNER_TEMP)throw new Error('Signing setup is restricted to an explicitly authorized GitHub-hosted release job.');
if(!['prepare','cleanup'].includes(action))throw new Error('Choose prepare or cleanup.');
if(process.platform==='linux'){console.log('Linux uses independently bootstrapped TUF authorization; no OS signing key was imported.');process.exit(0);}
const base=resolve(process.env.RUNNER_TEMP),directory=join(base,`ofe-signing-${process.env.GITHUB_RUN_ID}`),receipt=join(directory,'receipt.json');
const exec=(file,args,env=process.env)=>execFileSync(file,args,{encoding:'utf8',env,stdio:['ignore','pipe','pipe'],maxBuffer:1_048_576});
const powershell=join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const ps=(source,env=process.env)=>exec(powershell,['-NoLogo','-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop'; ${source}`],env);
const keychains=()=>exec('/usr/bin/security',['list-keychains','-d','user']).split('\n').map(value=>value.trim()).filter(Boolean).map(value=>JSON.parse(value));
const thumbprints=()=>JSON.parse(ps("ConvertTo-Json -Compress -InputObject @(Get-ChildItem Cert:\\CurrentUser\\My | ForEach-Object { $_.Thumbprint })"));
let state,phase='owned receipt initialization';
try{
  if(action==='prepare'){
    await mkdir(directory,{mode:0o700});
    state={format:'ofe-hosted-signing',run:process.env.GITHUB_RUN_ID,platform:process.platform,nonce:randomUUID(),directory,originalSearch:[],imported:[]};
    if(process.platform==='darwin')state.originalSearch=keychains();
    else if(process.platform!=='win32')throw new Error('Unsupported signing host.');
    await writeFile(receipt,JSON.stringify(state),{flag:'wx',mode:0o600});
    if(process.platform==='darwin'){
      phase='macOS protected configuration/keychain import';
      const required=['OFE_MAC_CERTIFICATE_P12','OFE_MAC_CERTIFICATE_PASSWORD','OFE_NOTARY_API_KEY','OFE_NOTARY_KEY_ID','OFE_NOTARY_ISSUER','OFE_MAC_SIGN_IDENTITY'];
      if(required.some(name=>!process.env[name]))throw new Error('Missing macOS protected signing/notary configuration.');
      const certificate=join(directory,'publisher.p12'),apiKey=join(directory,'notary.p8'),keychain=join(directory,'publisher.keychain-db'),password=randomBytes(32).toString('hex'),profile=`ofe-${process.env.GITHUB_RUN_ID}`;
      await writeFile(certificate,Buffer.from(process.env.OFE_MAC_CERTIFICATE_P12,'base64'),{mode:0o600,flag:'wx'});
      await writeFile(apiKey,process.env.OFE_NOTARY_API_KEY,{mode:0o600,flag:'wx'});
      state.keychain=keychain;await writeFile(receipt,JSON.stringify(state),{mode:0o600});
      exec('/usr/bin/security',['create-keychain','-p',password,keychain]);
      exec('/usr/bin/security',['set-keychain-settings','-lut','21600',keychain]);
      exec('/usr/bin/security',['unlock-keychain','-p',password,keychain]);
      exec('/usr/bin/security',['import',certificate,'-k',keychain,'-P',process.env.OFE_MAC_CERTIFICATE_PASSWORD,'-T','/usr/bin/codesign','-T','/usr/bin/security']);
      exec('/usr/bin/security',['set-key-partition-list','-S','apple-tool:,apple:,codesign:','-s','-k',password,keychain]);
      exec('/usr/bin/security',['list-keychains','-d','user','-s',keychain,...state.originalSearch]);
      exec('/usr/bin/xcrun',['notarytool','store-credentials',profile,'--key',apiKey,'--key-id',process.env.OFE_NOTARY_KEY_ID,'--issuer',process.env.OFE_NOTARY_ISSUER,'--keychain',keychain]);
      await appendFile(process.env.GITHUB_ENV,`OFE_NOTARY_KEYCHAIN_PROFILE=${profile}\nOFE_NOTARY_KEYCHAIN=${keychain}\n`);
    }else{
      phase='Windows protected certificate inventory/import';
      if(!process.env.OFE_WINDOWS_CERTIFICATE_PFX||!process.env.OFE_WINDOWS_CERTIFICATE_PASSWORD)throw new Error('Missing Windows protected certificate configuration.');
      const before=thumbprints(),certificate=join(directory,'publisher.pfx');await writeFile(certificate,Buffer.from(process.env.OFE_WINDOWS_CERTIFICATE_PFX,'base64'),{mode:0o600,flag:'wx'});
      const environment={...process.env,OFE_WINDOWS_CERTIFICATE_FILE:certificate};
      const expected=JSON.parse(ps("$password=ConvertTo-SecureString $env:OFE_WINDOWS_CERTIFICATE_PASSWORD -AsPlainText -Force; $data=Get-PfxData -FilePath $env:OFE_WINDOWS_CERTIFICATE_FILE -Password $password; ConvertTo-Json -Compress -InputObject @(@($data.EndEntityCertificates)+@($data.OtherCertificates) | ForEach-Object { $_.Thumbprint })",environment));
      if(!Array.isArray(expected)||!expected.length||expected.some(value=>!/^[A-F0-9]{40}$/.test(value)||before.includes(value)))throw new Error('The certificate bundle is invalid or would replace a pre-existing identity.');
      state.originalCertificates=before;state.expectedCertificates=expected;await writeFile(receipt,JSON.stringify(state),{mode:0o600});
      ps("$password=ConvertTo-SecureString $env:OFE_WINDOWS_CERTIFICATE_PASSWORD -AsPlainText -Force; Import-PfxCertificate -FilePath $env:OFE_WINDOWS_CERTIFICATE_FILE -CertStoreLocation Cert:\\CurrentUser\\My -Password $password | Out-Null",{...process.env,OFE_WINDOWS_CERTIFICATE_FILE:certificate});
      state.imported=thumbprints().filter(value=>!before.includes(value)&&expected.includes(value));
      if(!state.imported.length||state.imported.some(value=>!/^[A-F0-9]{40}$/.test(value)))throw new Error('Certificate import did not produce bounded new owned identities.');
      await writeFile(receipt,JSON.stringify(state),{mode:0o600});
    }
    console.log('Prepared only hosted job-owned temporary signing identities. Native packaging still verifies the pinned publisher and production bootstrap.');
  }else{
    let info;try{info=await lstat(receipt);}catch(error){if(error?.code==='ENOENT'){console.log('No owned signing receipt exists; no keychain or certificate was changed by cleanup.');process.exit(0);}throw error;}
    if(info.isSymbolicLink()||!info.isFile()||info.size>16384)throw new Error('Invalid signing cleanup receipt.');
    state=JSON.parse(await readFile(receipt,'utf8'));
    if(state.format!=='ofe-hosted-signing'||state.run!==process.env.GITHUB_RUN_ID||state.platform!==process.platform||state.directory!==directory||dirname(directory)!==base)throw new Error('Signing ownership changed.');
    const failures=[];
    if(process.platform==='darwin'){
      try{
        if(!Array.isArray(state.originalSearch)||state.originalSearch.some(value=>typeof value!=='string'))throw new Error('Invalid original keychain inventory.');
        const current=keychains(),remaining=current.filter(value=>value!==state.keychain);
        exec('/usr/bin/security',['list-keychains','-d','user','-s',...remaining]);
        if(JSON.stringify(keychains())!==JSON.stringify(remaining))throw new Error('Owned keychain search entry was not removed; concurrent entries were preserved.');
      }catch(error){failures.push(error);}
      if(state.keychain)try{
        if(state.keychain!==join(directory,'publisher.keychain-db'))throw new Error('Owned keychain path changed.');
        try{await lstat(state.keychain);exec('/usr/bin/security',['delete-keychain',state.keychain]);}catch(error){if(error?.code!=='ENOENT')throw error;}
      }catch(error){failures.push(error);}
    }else for(const thumb of new Set([...(state.imported??[]),...thumbprints().filter(value=>state.expectedCertificates?.includes(value)&&!state.originalCertificates?.includes(value))]))try{
      if(!/^[A-F0-9]{40}$/.test(thumb))throw new Error('Invalid imported certificate identity.');
      ps(`if(Test-Path 'Cert:\\CurrentUser\\My\\${thumb}'){Remove-Item 'Cert:\\CurrentUser\\My\\${thumb}'}; if(Test-Path 'Cert:\\CurrentUser\\My\\${thumb}'){throw 'Owned certificate remains'}`);
    }catch(error){failures.push(error);}
    if(failures.length)throw new AggregateError(failures,'Owned signing cleanup incomplete.');
    const owned=await lstat(directory);if(owned.isSymbolicLink()||!owned.isDirectory())throw new Error('Signing directory identity changed.');
    await rm(directory,{recursive:true});try{await lstat(directory);throw new Error('Signing directory remains.');}catch(error){if(error?.code!=='ENOENT')throw error;}
    console.log('Removed exact job-owned signing material and verified its directory/certificate cleanup.');
  }
}catch(error){
  console.error(`[OFE_RELEASE_SIGNING] Hosted ${action} failed during ${phase} (native exit ${Number.isInteger(error?.status)?error.status:'not available'}). Check protected secret names, certificate validity and the pinned identity/notary configuration. No secret values/native command arguments were logged. Preserve the private receipt for bounded cleanup; production packaging/publication must not continue.`);
  process.exitCode=1;
}
