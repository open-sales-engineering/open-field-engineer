import {useEffect,useState} from 'react';
import {z} from 'zod';
import type {Account,AppState} from '@ofe/contracts';
import {appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';

const schema=z.object({accountUpdatedAt:z.string(),sourceHash:z.string(),matches:z.array(z.object({id:z.uuid(),name:z.string(),category:z.string(),quote:z.string(),version:z.number(),sourceId:z.uuid(),sourceType:z.string()})),coverage:z.string()});
export default function CompetitorReview({account,onChange,readOnly=false}:{account:Account;onChange(state:AppState):void;readOnly?:boolean}){
  const [data,setData]=useState<z.infer<typeof schema>>(),[selected,setSelected]=useState<string[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;void client.request(`/accounts/${account.id}/competitor-matches`,schema).then(result=>{if(!active)return;if(result.ok)setData(result.value);else setError(result.error.message);});return()=>{active=false;};},[account.id,account.updatedAt]);
  async function apply(){if(!data)return;setBusy(true);const result=await client.request(`/accounts/${account.id}/competitor-reviews`,appStateSchema,'POST',{sourceHash:data.sourceHash,competitorIds:selected});setBusy(false);if(result.ok){onChange(result.value);setSelected([]);}else setError(result.error.message);}
  return <section className="competitor-review">{error&&<p role="alert" className="form-error">{error}</p>}{!data&&!error&&<p role="status" className="help">Checking bounded competitor evidence...</p>}{data&&<details open={data.matches.length>0}><summary>Observed competitor name/alias matches <span className="tag">{data.matches.length}</span></summary><p className="help">{data.coverage}</p>{data.matches.map((match,index)=><article key={`${match.id}:${index}`}><label className="check-label"><input type="checkbox" disabled={busy||readOnly} checked={selected.includes(match.id)} onChange={event=>setSelected(event.target.checked?[...new Set([...selected,match.id])]:selected.filter(id=>id!==match.id))}/>{match.name} / {match.category}</label><blockquote>{match.quote}</blockquote><p className="help">{match.sourceType}: {match.sourceId}</p></article>)}{!data.matches.length?<p className="help">No exact observed competitor matches in the bounded saved evidence.</p>:<button type="button" className="button secondary" disabled={busy||readOnly||!selected.length} onClick={()=>{void apply();}}>Apply explicitly reviewed competitors</button>}</details>}</section>;
}
