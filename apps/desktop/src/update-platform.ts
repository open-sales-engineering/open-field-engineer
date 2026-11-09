import {spawn} from 'node:child_process';
import {extname,win32} from 'node:path';
import {lstat} from 'node:fs/promises';
import {z} from 'zod';
import {updatePolicySchema,type UpdatePolicy} from '@ofe/contracts/domain';
import {NativeError} from './native-files.js';

export interface VerificationCommand{(executable:string,args:string[],signal:AbortSignal,extraEnvironment?:Record<string,string>):Promise<{code:number;stdout:string;stderr:string}>;}
export const verificationCommand:VerificationCommand=(executable,args,signal,extraEnvironment)=>new Promise((resolve,reject)=>{
  const child=spawn(executable,args,{shell:false,stdio:['ignore','pipe','pipe'],signal,env:{PATH:process.env.PATH??'',SystemRoot:process.env.SystemRoot??'',LANG:'C',...extraEnvironment}});
  let stdout='',stderr='',length=0,overflow=false;
  const collect=(kind:'stdout'|'stderr',data:Buffer)=>{length+=data.length;if(length>32_768){overflow=true;child.kill();return;}if(kind==='stdout')stdout+=data.toString('utf8');else stderr+=data.toString('utf8');};
  child.stdout.on('data',data=>collect('stdout',data));child.stderr.on('data',data=>collect('stderr',data));
  child.once('error',()=>reject(new NativeError('OFE_UPDATE_SIGNATURE_TOOL','The fixed native signature verifier could not run. No installer was authorized.')));
  child.once('close',code=>{if(overflow)reject(new NativeError('OFE_UPDATE_SIGNATURE_TOOL','Native signature output exceeded its supported budget.'));else resolve({code:code??-1,stdout,stderr});});
});
export class PlatformUpdateVerifier{
  constructor(readonly platform:string,readonly executable:string,readonly packaged:boolean,readonly run:VerificationCommand=verificationCommand){}
  async verifyCurrent(policy:UpdatePolicy,signal:AbortSignal){
    policy=updatePolicySchema.parse(policy);
    if(!this.packaged)throw new NativeError('OFE_UPDATE_DEVELOPMENT','Unsigned development clients cannot authorize installer actions.');
    if(policy.platform!==this.platform)throw new NativeError('OFE_UPDATE_PLATFORM','The publisher policy differs from this running platform.');
    if(policy.unsignedDevelopment&&policy.signer.kind==='tuf'&&policy.channel==='preview'&&policy.delivery==='archive')return;
    const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(60_000)]);
    if(this.platform==='darwin'&&policy.signer.kind==='apple'){
      const marker='.app/',index=this.executable.lastIndexOf(marker);
      if(index<0)throw new NativeError('OFE_UPDATE_APP_SIGNATURE','The current signed application bundle could not be identified.');
      const app=this.executable.slice(0,index+4),current=await this.apple(app,policy.signer.teamId,requestSignal);
      if(!current.includes(`Identifier=${policy.appId}\n`))throw new NativeError('OFE_UPDATE_APP_SIGNATURE','The running signed app identity differs from the baked publisher policy.');
      return;
    }
    if(this.platform==='win32'&&policy.signer.kind==='authenticode'){await this.windows(this.executable,policy.signer.certificateThumbprint,requestSignal);return;}
    if(this.platform==='linux'&&policy.signer.kind==='tuf')return;
    throw new NativeError('OFE_UPDATE_PLATFORM','No authenticated running-application policy matches this platform.');
  }
  async verifyApplication(application:string,policy:UpdatePolicy,signal:AbortSignal){
    await this.verifyCurrent(policy,signal);
    if(policy.delivery!=='archive')throw new NativeError('OFE_UPDATE_INSTALLER','Extracted application verification requires the exact authenticated archive delivery policy.');
    if(policy.unsignedDevelopment||this.platform==='linux'&&policy.signer.kind==='tuf')return;
    const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(60_000)]);
    if(this.platform==='darwin'&&policy.signer.kind==='apple'){
      const details=await this.apple(application,policy.signer.teamId,requestSignal);
      if(!details.includes(`Identifier=${policy.appId}\n`))throw new NativeError('OFE_UPDATE_APP_SIGNATURE','The extracted application identifier differs from the pinned publisher policy.');
      const assessed=await this.run('/usr/sbin/spctl',['--assess','--type','execute','--verbose=2',application],requestSignal);
      if(assessed.code!==0)throw new NativeError('OFE_UPDATE_NOTARIZATION','The operating system did not accept the extracted signed/notarized application. No protection was disabled.');
      return;
    }
    if(this.platform==='win32'&&policy.signer.kind==='authenticode'){await this.windows(win32.join(application,'open-field-engineer.exe'),policy.signer.certificateThumbprint,requestSignal);return;}
    throw new NativeError('OFE_UPDATE_PLATFORM','No approved extracted-application signature policy matches this platform.');
  }
  async ensureUnused(application:string,allowedPids:number[],signal:AbortSignal){
    try{const info=await lstat(application);if(info.isSymbolicLink()||!info.isDirectory())throw new NativeError('OFE_UPDATE_STORAGE','The fixed application root changed before process coordination.');}
    catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')return;throw error;}
    let pids:number[];
    const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(60_000)]);
    if(this.platform==='win32'){
      const executable=win32.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
      const result=await this.run(executable,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; $ids=@(Get-Process | Where-Object { $_.Path -and $_.Path -ieq $env:OFE_VERIFY_APPLICATION } | ForEach-Object { $_.Id }); ConvertTo-Json -InputObject $ids -Compress"],requestSignal,{OFE_VERIFY_APPLICATION:win32.join(application,'open-field-engineer.exe')});
      if(result.code!==0||result.stderr.trim())throw new NativeError('OFE_UPDATE_PROCESS_CHECK','The fixed application-process check failed. Close other profiles and inspect OS permissions; no process was terminated.');
      let raw:unknown;try{raw=JSON.parse(result.stdout);}catch{throw new NativeError('OFE_UPDATE_PROCESS_CHECK','The application-process checker returned invalid output. No replacement was attempted.');}
      const parsed=z.array(z.number().int().positive()).max(256).safeParse(raw);
      if(!parsed.success)throw new NativeError('OFE_UPDATE_PROCESS_CHECK','The bounded application-process list is invalid.');
      pids=parsed.data;
    }else{
      const executable=this.platform==='darwin'?'/usr/sbin/lsof':'/usr/bin/lsof';
      const result=await this.run(executable,['-n','-P','-F','p','+D',application],requestSignal);
      if(![0,1].includes(result.code)||result.stderr.trim())throw new NativeError('OFE_UPDATE_PROCESS_CHECK','The fixed application-file process check failed. Install the supported lsof tool or close other profiles; no process or protection was changed.');
      pids=result.stdout.split(/\r?\n/).filter(line=>Boolean(line)&&!/^f(?:cwd|rtd|txt|mem|DEL|NOFD|[0-9]+)$/.test(line)).map(line=>{
        const parsed=/^p([1-9]\d*)$/.exec(line);if(!parsed||!Number.isSafeInteger(Number(parsed[1])))throw new NativeError('OFE_UPDATE_PROCESS_CHECK','The application holder list contains unverified output.');
        return Number(parsed[1]);
      });
    }
    if(pids.some(pid=>!allowedPids.includes(pid)))throw new NativeError('OFE_UPDATE_BUSY','Another process or client profile still uses this application. Close it before updating; it was not terminated.');
  }
  async verify(file:string,policy:UpdatePolicy,signal:AbortSignal){
    await this.verifyCurrent(policy,signal);const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(60_000)]);
    if(this.platform==='darwin'&&policy.signer.kind==='apple'){
      const extension=extname(file);
      if(extension==='.dmg'){
        await this.apple(file,policy.signer.teamId,requestSignal);
        const assessed=await this.run('/usr/sbin/spctl',['--assess','--type','open','--context','context:primary-signature','--verbose=2',file],requestSignal);
        if(assessed.code!==0)throw new NativeError('OFE_UPDATE_NOTARIZATION','The operating system did not accept this signed/notarized disk image.');
      }else if(extension==='.pkg'){
        const checked=await this.run('/usr/sbin/pkgutil',['--check-signature',file],requestSignal);
        if(checked.code!==0||!`${checked.stdout}\n${checked.stderr}`.includes(`(${policy.signer.teamId})`))throw new NativeError('OFE_UPDATE_APP_SIGNATURE','The installer package signature does not match the pinned publisher.');
        const assessed=await this.run('/usr/sbin/spctl',['--assess','--type','install','--verbose=2',file],requestSignal);
        if(assessed.code!==0)throw new NativeError('OFE_UPDATE_NOTARIZATION','The operating system did not accept this signed/notarized package.');
      }else throw new NativeError('OFE_UPDATE_INSTALLER','The macOS artifact is not an allowed installer.');
      return;
    }
    if(this.platform==='win32'&&policy.signer.kind==='authenticode'){
      await this.windows(file,policy.signer.certificateThumbprint,requestSignal);return;
    }
    if(this.platform==='linux'&&policy.signer.kind==='tuf')return;
    throw new NativeError('OFE_UPDATE_PLATFORM','No native signature policy is available for this artifact platform.');
  }
  private async windows(path:string,thumbprint:string,signal:AbortSignal){
    const executable=win32.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const result=await this.run(executable,['-NoProfile','-NonInteractive','-Command',"$s=Get-AuthenticodeSignature -LiteralPath $env:OFE_VERIFY_INSTALLER; [pscustomobject]@{Status=$s.Status.ToString(); Thumbprint=$s.SignerCertificate.Thumbprint}|ConvertTo-Json -Compress"],signal,{OFE_VERIFY_INSTALLER:path});
    let value:unknown;try{value=JSON.parse(result.stdout);}catch{throw new NativeError('OFE_UPDATE_APP_SIGNATURE','Native Authenticode verification returned an invalid result.');}
    const parsed=z.object({Status:z.literal('Valid'),Thumbprint:z.string()}).safeParse(value);
    if(result.code!==0||!parsed.success||parsed.data.Thumbprint.toUpperCase()!==thumbprint)throw new NativeError('OFE_UPDATE_APP_SIGNATURE','The running app/installer does not have the pinned valid Authenticode signature.');
  }
  private async apple(path:string,team:string,signal:AbortSignal){
    const verify=await this.run('/usr/bin/codesign',['--verify','--strict','--verbose=2',path],signal);
    if(verify.code!==0)throw new NativeError('OFE_UPDATE_APP_SIGNATURE','Native code-signature verification rejected the running app or downloaded artifact.');
    const details=await this.run('/usr/bin/codesign',['--display','--verbose=4',path],signal),text=`${details.stdout}\n${details.stderr}\n`;
    if(details.code!==0||!text.includes(`TeamIdentifier=${team}\n`))throw new NativeError('OFE_UPDATE_APP_SIGNATURE','The signed publisher team differs from the installed trust policy.');return text;
  }
}
