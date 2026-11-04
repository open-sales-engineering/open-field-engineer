import {useEffect,useState} from 'react';
import {z} from 'zod';
import {careerFileSchema,careerFileVersionSchema,careerStateSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';

type File=z.infer<typeof careerFileSchema>;
type Version=z.infer<typeof careerFileVersionSchema>;
export function CareerFiles({revision}:{revision:number}){
  const [files,setFiles]=useState<File[]>([]),[versions,setVersions]=useState<Version[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [recovering,setRecovering]=useState<{file:File;version?:Version}>();
  useEffect(()=>{let active=true;void client.request('/career/files',z.array(careerFileSchema)).then(result=>{if(!active)return;if(result.ok)setFiles(result.value);else setError(result.error.message);});return()=>{active=false;};},[revision]);
  async function reload(){const result=await client.request('/career/files',z.array(careerFileSchema));if(result.ok)setFiles(result.value);else setError(result.error.message);}
  async function project(){setBusy(true);setError('');const result=await client.request('/career/file-projections',careerStateSchema,'POST');setBusy(false);await reload();if(!result.ok)setError(result.error.message);}
  async function history(){const result=await client.request('/career/file-history',z.array(careerFileVersionSchema));if(result.ok)setVersions(result.value);else setError(result.error.message);}
  async function recover(){
    if(!recovering)return;setBusy(true);setError('');
    const result=await client.request('/career/file-recovery',z.array(careerFileSchema),'POST',{path:recovering.file.path,expectedVersion:recovering.file.version,expectedDiskHash:recovering.file.diskHash,action:recovering.version?'restore-history':'project-records',historyId:recovering.version?.id});
    setBusy(false);if(result.ok){setRecovering(undefined);await reload();}else setError(result.error.message);
  }
  return <section className="panel panel-padding"><h3>Private Markdown ledger and weekly artifacts</h3><p className="help">Owner-private server files, not the shared Note Vault. External edits and committed records are preserved as separate history. Restoring Markdown never changes committed impact/answers.</p>{error&&<p role="alert" className="form-error">{error}</p>}<div className="row-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>{void project();}}>Project private Career Markdown</button><button type="button" className="text-button" onClick={()=>{void history();}}>Load private file history</button><button type="button" className="text-button" onClick={()=>{void reload();}}>Reload file state</button></div>
    {files.map(file=><article className="career-row" key={file.path}><div><strong>{file.path}</strong><p className={file.status==='conflict'||file.status==='error'?'form-error':'help'}>{file.status} / version {file.version}</p>{file.status==='conflict'&&<p role="alert">The external Markdown differs from committed records. Both versions were preserved; review history before replacing either.</p>}</div><button type="button" className="button secondary" disabled={busy} onClick={()=>setRecovering({file})}>Review current-record projection</button></article>)}
    {versions.map(version=><details key={version.id}><summary>{version.path} / {version.origin} / {version.createdAt}</summary><pre>{version.content}</pre><p className="help">Full-version hash: {version.hash}. At most 40 bounded previews are shown; recovery uses the full stored content.</p><button type="button" className="text-button" onClick={()=>{const file=files.find(file=>file.path===version.path);if(file)setRecovering({file,version});else setError('Reload the current file state before historical recovery.');}}>Review historical Markdown recovery</button></details>)}
    {recovering&&<Modal title="Review private Markdown file recovery" onClose={()=>setRecovering(undefined)} busy={busy}><div className="form-stack"><p>{recovering.version?'Restore this full historical Markdown version':'Project current committed records'} for {recovering.file.path}. Current external text is preserved in history first. Career facts and saved answers are unchanged.</p>{error&&<p role="alert" className="form-error">{error}</p>}<p className="help">Expected external hash: {recovering.file.diskHash??'file absent'}; state version {recovering.file.version}. A newer external edit blocks recovery.</p><button type="button" className="button danger" disabled={busy} onClick={()=>{void recover();}}>Confirm this private file recovery</button></div></Modal>}
  </section>;
}
