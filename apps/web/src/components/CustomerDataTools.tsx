import {useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {customerImportColumns,customerImportPreviewSchema,customerExportSchema} from '@ofe/contracts/domain';
import {appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';
import {ActionMenu} from './ActionMenu';
import {Download,Upload} from 'lucide-react';

type Preview=z.infer<typeof customerImportPreviewSchema>;
type Choice={index:number;action:'create'|'merge'|'skip';targetId?:string;allowDuplicate:boolean};
export default function CustomerDataTools({state,onChange,empty=false}:{state:AppState;onChange(state:AppState):void;empty?:boolean}){
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [file,setFile]=useState<{filename:string;base64:string}>(),[headers,setHeaders]=useState<string[]>([]);
  const [preview,setPreview]=useState<Preview>(),[choices,setChoices]=useState<Record<number,Choice>>({});
  const [saved,setSaved]=useState<Preview[]>([]);
  useEffect(()=>{let alive=true;void client.request('/customers/imports',z.array(customerImportPreviewSchema)).then(result=>{if(!alive)return;if(result.ok)setSaved(result.value);else setError(result.error.message);});return()=>{alive=false;};},[]);
  function choosePreview(value:Preview){
    setPreview(value);setChoices(Object.fromEntries(value.rows.map(row=>[row.index,{index:row.index,action:row.candidates.length?'skip':'create',allowDuplicate:false}])));setOpen(true);
  }
  async function upload(upload:File|undefined){
    if(!upload)return;
    if(upload.size>8_000_000){setError('Customer CSV files are limited to 8 MB.');return;}
    setBusy(true);setError('');
    let bytes:Uint8Array;
    try{bytes=new Uint8Array(await upload.arrayBuffer());}catch{console.error('[OFE_IMPORT_FILE] The selected CSV could not be read.');setBusy(false);setError('The selected CSV could not be read. Choose the file again.');return;}
    let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
    const value={filename:upload.name,base64:btoa(binary)};
    const result=await client.request('/customers/imports/headers',z.object({headers:z.array(z.string())}),'POST',value);
    setBusy(false);if(result.ok){setFile(value);setHeaders(result.value.headers);setPreview(undefined);}else setError(result.error.message);
  }
  async function map(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!file)return;const form=new FormData(event.currentTarget);
    const mapping=Object.fromEntries(customerImportColumns.filter(column=>form.get(column)).map(column=>[column,String(form.get(column))]));
    setBusy(true);setError('');const result=await client.request('/customers/imports/previews',customerImportPreviewSchema,'POST',{file,mapping});
    setBusy(false);if(result.ok)choosePreview(result.value);else setError(result.error.message);
  }
  async function apply(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!preview)return;const form=new FormData(event.currentTarget);
    setBusy(true);setError('');
    const result=await client.request(`/customers/imports/${preview.id}/applications`,appStateSchema,'POST',{mergeStrategy:form.get('mergeStrategy'),rows:Object.values(choices)});
    setBusy(false);if(result.ok){onChange(result.value);setOpen(false);setSaved(rows=>rows.filter(row=>row.id!==preview.id));setPreview(undefined);}else setError(result.error.message);
  }
  async function exportData(format:'csv'|'xlsx'){
    setBusy(true);setError('');const result=await client.request(`/customers/exports?format=${format}`,customerExportSchema);setBusy(false);
    if(result.ok)client.downloadBytes(result.value.filename,Uint8Array.from(atob(result.value.base64),character=>character.charCodeAt(0)),result.value.mimeType);else setError(result.error.message);
  }
  const startImport=()=>{setOpen(true);setPreview(undefined);};
  return <div className="customer-data-tools">
    {empty&&<button type="button" className="button secondary" disabled={busy||state.role==='viewer'} onClick={startImport}><Upload size={16} aria-hidden="true"/>Import customers from CSV</button>}
    <ActionMenu label="Import / export" actions={[
      {label:'Import customers from CSV',icon:Upload,disabled:busy||state.role==='viewer',onSelect:startImport},
      {label:'Export customer CSV',icon:Download,disabled:busy,onSelect:()=>{void exportData('csv');}},
      {label:'Export multi-sheet workbook',icon:Download,disabled:busy,onSelect:()=>{void exportData('xlsx');}},
    ]}/>
    {saved.map(value=><button key={value.id} type="button" className="text-button" disabled={busy||state.role==='viewer'} onClick={()=>choosePreview(value)}>Resume {value.rows.length}-row import review</button>)}
    {error&&!open&&<p role="alert" className="form-error">{error}</p>}
    {open&&<Modal title="Map and review customer CSV import" onClose={()=>setOpen(false)} busy={busy} wide>
      <div className="form-stack">{error&&<p role="alert" className="form-error">{error}</p>}<p className="help">Every row needs an explicit create, merge or skip decision. Exact-name/alias matches are proposed, never silently chosen. Preview expires after 30 minutes; workspace changes require a fresh preview.</p>
      <label>Customer CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={event=>{void upload(event.target.files?.[0]);}}/></label>
      {file&&!preview&&<form className="form-stack" onSubmit={event=>{void map(event);}}>{customerImportColumns.map(column=><label key={column}>Map {column}<select name={column} required={column==='name'} defaultValue={headers.find(header=>header.toLowerCase()===column.toLowerCase())??''}><option value="">Not imported</option>{headers.map(header=><option key={header}>{header}</option>)}</select></label>)}<button type="submit" className="button" disabled={busy}>Preview mapped customer rows</button></form>}
      {preview&&<form className="form-stack" onSubmit={event=>{void apply(event);}}><label>Merge behavior<select name="mergeStrategy"><option value="fill-empty">Fill empty fields only</option><option value="replace-mapped">Replace explicitly mapped fields</option></select></label>{preview.rows.map(row=><section className="panel panel-padding" key={row.index}><h3>Row {row.index+2}: {row.fields.name}</h3><pre>{JSON.stringify(row.fields,null,2)}</pre>{row.duplicateInFile&&<p className="warning-text">This name occurs more than once in the file. Review duplicates explicitly.</p>}<label>Row action<select value={choices[row.index]?.action??'skip'} onChange={event=>{const action=z.enum(['create','merge','skip']).parse(event.target.value);setChoices(current=>({...current,[row.index]:{...current[row.index]!,action,targetId:undefined}}));}}><option value="create">Create a separate customer</option><option value="skip">Skip this row</option>{row.candidates.length>0&&<option value="merge">Merge one observed existing customer</option>}</select></label>{choices[row.index]?.action==='merge'&&<label>Existing customer<select required value={choices[row.index]?.targetId??''} onChange={event=>setChoices(current=>({...current,[row.index]:{...current[row.index]!,targetId:event.target.value}}))}><option value="">Choose an exact candidate</option>{row.candidates.map(candidate=><option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}</select></label>}{choices[row.index]?.action==='create'&&(row.candidates.length>0||row.duplicateInFile)&&<label className="check-label"><input type="checkbox" checked={choices[row.index]?.allowDuplicate??false} onChange={event=>setChoices(current=>({...current,[row.index]:{...current[row.index]!,allowDuplicate:event.target.checked}}))}/>I intentionally want a separate duplicate customer</label>}</section>)}<footer className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={()=>setPreview(undefined)}>Remap / refresh preview</button><button type="submit" className="button" disabled={busy}>Apply all reviewed row decisions</button></footer></form>}
      </div>
    </Modal>}
  </div>;
}
