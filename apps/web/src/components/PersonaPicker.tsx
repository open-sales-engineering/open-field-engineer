import {useId} from 'react';
import type {Persona} from '@ofe/contracts/domain';
import {navigation} from '../navigation';
import {personaOptions} from '../personas';

export function PersonaPicker({legend,value,onChange,disabled=false}:{legend:string;value:Persona;onChange(persona:Persona):void;disabled?:boolean}){
  const name=useId();
  return <fieldset className="persona-picker"><legend>{legend}</legend>
    <p className="help">Your role tailors labels, the overview and which destinations are shown by default. Stored records, permissions, integrations and approvals do not change.</p>
    <div className="persona-options">{personaOptions.map(option=>{
      const hidden=option.hidden.map(page=>navigation.find(item=>item.id===page)?.label??page);
      const id=`${name}-${option.id}`;
      return <label className="persona-option" key={option.id}><input type="radio" name={name} value={option.id} checked={value===option.id} disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={`${id}-copy`} onChange={()=>onChange(option.id)}/>
        <strong id={`${id}-label`}>{option.label}</strong><span className="persona-copy" id={`${id}-copy`}><small>{option.summary}</small>
          <span className="persona-vocabulary">{[option.terms.account.many,option.terms.engagement.many,option.terms.task.many].map(term=><span className="tag" key={term}>{term}</span>)}</span>
          <small className="persona-hidden">{hidden.length?`Hidden by default: ${hidden.join(', ')}`:'Every destination shown'}</small>
        </span>
      </label>;
    })}</div>
  </fieldset>;
}
