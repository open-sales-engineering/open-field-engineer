import {readFile} from 'node:fs/promises';
import {z} from 'zod';
import type {WorkspaceRepository} from './repository.js';
import {boundedText} from './context.js';
import {OperationError} from './errors.js';
import {APP_VERSION} from '@ofe/contracts/domain';

const documents=['setup','workflows','company-configuration','integrations','architecture','privacy','career-memory','customer-data','calendar-workflows','personal-workspace','native-account-actions','native-mailboxes','portable-workflows-memory','writing-research','semantic-source-planning','model-capabilities','native-files','operations-diagnostics','native-protection-recovery','native-signed-updates','distribution','troubleshooting'] as const;
export const safeTables=['accounts','entries','workspace_company_configurations','workspace_catalog','workspace_documents','customer_followups','customer_feedback','rfi_documents','rfi_questions','rfi_sources','product_releases','field_events','career_records','memory_entries','internal_reminders','task_schedules','calendar_events','demo_records','call_source_links','writing_proposals'] as const;
export class AppHelpService{
  constructor(readonly repository:WorkspaceRepository){}
  async knowledge(query=''){
    const terms=query.toLowerCase().match(/[a-z0-9]{3,}/g)??[];
    const results=[];
    for(const name of documents){
      let content:string;
      try{content=await readFile(new URL(`../../../docs/${name}.md`,import.meta.url),'utf8');}
      catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')throw new OperationError('OFE_HELP_UNAVAILABLE','The server deployment is missing its product-help documentation. Deploy the committed docs alongside the built server.',503);throw error;}
      const score=terms.filter(term=>`${name} ${content}`.toLowerCase().includes(term)).length;
      if(!terms.length||score)results.push({name,score,excerpt:boundedText(content,5000)});
    }
    return{documents:results.sort((a,b)=>b.score-a.score).slice(0,5),coverage:'Committed application usage docs only. No customer, Career or integration-source data was retrieved.',bugReport:{title:'Open Field Engineer problem',body:`## Environment\nApp: Open Field Engineer ${APP_VERSION}\nServer Node: ${process.version}\nServer platform: ${process.platform}/${process.arch}\nArchitecture: authenticated Express/PostgreSQL with browser/thin desktop clients\n\n## Problem\nDescribe the problem without customer data or credentials.\n\n## Reproduction\n1. Describe the action.\n2. Expected behavior.\n3. Actual behavior.\n\n## Error evidence\nInclude the safe error code and request ID, not source response bodies or tokens.`}};
  }
  async schema(input:unknown){
    const data=z.object({table:z.enum(safeTables).optional(),offset:z.coerce.number().int().min(0).max(1000).default(0),limit:z.coerce.number().int().min(1).max(100).default(50)}).strict().parse(input);
    return this.repository.transaction(async client=>{
      const columns=await client.query("SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[]) AND ($2::text IS NULL OR table_name=$2) ORDER BY table_name,ordinal_position OFFSET $3 LIMIT $4",[safeTables,data.table??null,data.offset,data.limit]);
      const relationships=await client.query("SELECT rel.relname AS table_name,con.conname,pg_get_constraintdef(con.oid) AS relationship FROM pg_constraint con JOIN pg_class rel ON rel.oid=con.conrelid JOIN pg_namespace ns ON ns.oid=rel.relnamespace WHERE ns.nspname='public' AND con.contype='f' AND rel.relname=ANY($1::text[]) AND ($2::text IS NULL OR rel.relname=$2) ORDER BY rel.relname,con.conname LIMIT 100",[safeTables,data.table??null]);
      return{columns:columns.rows.map(row=>z.object({table_name:z.string(),column_name:z.string(),data_type:z.string(),is_nullable:z.string()}).parse(row)),relationships:relationships.rows.map(row=>z.object({table_name:z.string(),conname:z.string(),relationship:z.string()}).parse(row)),offset:data.offset,limit:data.limit,coverage:'Allowlisted business-schema metadata only. No physical table rows, authentication tables, SQL execution or environment variables are exposed.'};
    });
  }
}
