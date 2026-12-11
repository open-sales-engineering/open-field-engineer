import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import writeExcelFile,{type Cell,type SheetData} from 'write-excel-file/node';
import {accountSchema,accountStatusSchema} from '@ofe/contracts';
import {catalogLabel,customerImportFileSchema,customerImportMappingSchema,customerImportPreviewSchema,customerImportFieldsSchema,normalizeCustomerName} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {parseDocument} from './document-parser.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';
import {csvCell} from './spreadsheet.js';

export class CustomerDataService{
  constructor(readonly repository:WorkspaceRepository){}
  private async file(input:unknown){
    requireWrite(this.repository.principal);const data=customerImportFileSchema.parse(input);
    if(!/^[A-Za-z0-9+/]*={0,2}$/.test(data.base64))throw new OperationError('OFE_IMPORT_ENCODING','The CSV upload is not valid base64.');
    const parsed=await parseDocument(data.filename,Buffer.from(data.base64,'base64'));
    const rows=parsed.tables[0]?.rows;
    if(!rows||rows.length<2)throw new OperationError('OFE_IMPORT_EMPTY','Provide a CSV header and at least one customer row.');
    const headers=z.array(z.string().trim().min(1).max(200)).min(1).max(100).parse(rows[0]);
    if(new Set(headers).size!==headers.length)throw new OperationError('OFE_IMPORT_HEADERS','CSV column names must be unique.');
    return{headers,rows:rows.slice(1).filter(row=>row.some(value=>value.trim()))};
  }
  async headers(input:unknown){return{headers:(await this.file(input)).headers};}
  async preview(input:unknown){
    const data=z.object({file:customerImportFileSchema,mapping:customerImportMappingSchema}).strict().parse(input);
    const file=await this.file(data.file);
    const mappingEntries=Object.entries(data.mapping);
    if(mappingEntries.some(([,header])=>!file.headers.includes(header)))throw new OperationError('OFE_IMPORT_MAPPING','A mapped CSV column is missing.');
    const workspace=await this.repository.snapshot();
    const statuses=(await this.repository.state()).catalog.filter(row=>row.kind==='status');
    const names=file.rows.map(row=>normalizeCustomerName(row[file.headers.indexOf(data.mapping.name!)]??''));
    const rows=file.rows.map((row,index)=>{
      const fields:Record<string,unknown>={};
      for(const[key,header]of mappingEntries){
        const value=row[file.headers.indexOf(header)]??'';
        if(key==='aliases'||key==='emailDomains')fields[key]=value.split(/[,;\n]/).map(value=>value.trim()).filter(Boolean);
        else if(key==='annualRevenue'){
          if(!value.trim())continue;
          if(!/^\d+(?:\.\d+)?$/.test(value.trim()))throw new OperationError('OFE_IMPORT_REVENUE',`CSV row ${index+2} has an invalid non-negative decimal revenue.`);
          fields[key]=Number(value);
        }else if(key==='status'&&value){
          const neutral=accountStatusSchema.safeParse(value);
          if(neutral.success)fields.status=neutral.data;
          else{
            const matches=statuses.filter(status=>normalizeCustomerName(String(status.data.name))===normalizeCustomerName(value));
            if(matches.length!==1)throw new OperationError('OFE_IMPORT_STATUS',`CSV row ${index+2} does not identify one configured status.`);
            fields.status=matches[0]!.data.semanticStatus;fields.customStatusId=matches[0]!.id;
          }
        }else if(key==='status')continue;
        else fields[key]=key==='currency'?value.toUpperCase():value;
      }
      const checked=customerImportFieldsSchema.parse(fields);
      if(checked.annualRevenue!==undefined&&!checked.currency)throw new OperationError('OFE_IMPORT_CURRENCY',`CSV row ${index+2} needs an observed currency for its imported revenue.`);
      const name=normalizeCustomerName(checked.name);
      const candidates=workspace.accounts.filter(account=>[account.name,...account.aliases??[]].some(value=>normalizeCustomerName(value)===name)).map(account=>({id:account.id,name:account.name}));
      return{index,fields:checked,candidates,duplicateInFile:names.filter(value=>value===name).length>1};
    });
    const preview=customerImportPreviewSchema.parse({id:randomUUID(),revision:workspace.revision,expiresAt:new Date(Date.now()+1800_000).toISOString(),rows});
    await this.repository.transaction(client=>client.query('INSERT INTO customer_imports(workspace_id,user_id,id,body,expires_at) VALUES($1,$2,$3,$4,$5)',[this.repository.principal.workspaceId,this.repository.principal.user.id,preview.id,preview,preview.expiresAt]));
    return preview;
  }
  async previews(){
    return this.repository.transaction(async client=>(await client.query('SELECT body FROM customer_imports WHERE workspace_id=$1 AND user_id=$2 AND NOT is_applied AND expires_at>now() ORDER BY created_at DESC LIMIT 10',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>customerImportPreviewSchema.parse(row.body)));
  }
  async apply(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const decision=z.object({mergeStrategy:z.enum(['replace-mapped','fill-empty']),rows:z.array(z.object({index:z.number().int().nonnegative(),action:z.enum(['create','merge','skip']),targetId:z.uuid().optional(),allowDuplicate:z.boolean().default(false)}).strict()).max(1000)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const source=await client.query('SELECT body FROM customer_imports WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND NOT is_applied AND expires_at>now() FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if(!source.rowCount)throw new OperationError('OFE_IMPORT_STALE','This import expired or was already applied.',409);
      const preview=customerImportPreviewSchema.parse(source.rows[0]?.body);
      const revision=await client.query('SELECT revision::integer AS revision FROM workspaces WHERE id=$1',[this.repository.principal.workspaceId]);
      if(revision.rows[0]?.revision!==preview.revision)throw new OperationError('OFE_IMPORT_STALE','The workspace changed after preview. Build a fresh preview before merging.',409);
      if(decision.rows.length!==preview.rows.length||new Set(decision.rows.map(row=>row.index)).size!==preview.rows.length)throw new OperationError('OFE_IMPORT_SELECTION','Review every CSV row exactly once.');
      const accounts=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 FOR UPDATE',[this.repository.principal.workspaceId])).rows.map(row=>accountSchema.parse(row.body));
      for(const choice of decision.rows){
        const row=preview.rows.find(row=>row.index===choice.index);
        if(!row)throw new OperationError('OFE_IMPORT_SELECTION','The selected CSV row is not in this preview.');
        if(choice.action==='skip')continue;
        const target=choice.action==='merge'?accounts.find(account=>account.id===choice.targetId):undefined;
        if(choice.action==='merge'&&(!target||!row.candidates.some(candidate=>candidate.id===target.id)))throw new OperationError('OFE_IMPORT_MATCH','Choose one exact observed account match before merging.');
        if(choice.action==='create'&&!choice.allowDuplicate&&accounts.some(account=>[account.name,...account.aliases??[]].some(name=>normalizeCustomerName(name)===normalizeCustomerName(row.fields.name))))throw new OperationError('OFE_IMPORT_DUPLICATE','A matching customer exists. Choose it, skip the row or explicitly allow a separate duplicate.',409);
        const previousFields=z.record(z.string(),z.unknown()).parse(target??{});
        const incoming=Object.fromEntries(Object.entries(row.fields).filter(([key])=>{
          const previous=previousFields[key==='customStatusId'?'status':key];
          return !target||decision.mergeStrategy==='replace-mapped'||previous===undefined||previous===''||Array.isArray(previous)&&previous.length===0;
        }));
        const now=new Date().toISOString();const account=accountSchema.parse({name:row.fields.name,industry:'',website:'',notes:'',...target,...incoming,id:target?.id??randomUUID(),createdAt:target?.createdAt??now,updatedAt:now});
        if(target?.crm&&(account.annualRevenue!==target.annualRevenue||account.currency!==target.currency))account.crm={...target.crm,verifiedAt:undefined};
        await client.query('INSERT INTO accounts(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,id) DO UPDATE SET body=excluded.body,updated_at=now()',[this.repository.principal.workspaceId,account.id,account,this.repository.principal.user.id]);
        const previous=accounts.findIndex(row=>row.id===account.id);if(previous>=0)accounts[previous]=account;else accounts.push(account);
      }
      await client.query('UPDATE customer_imports SET is_applied=true WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'customers.imported',$3,$4)",[this.repository.principal.workspaceId,this.repository.principal.user.id,id,{rows:preview.rows.length,mergeStrategy:decision.mergeStrategy}]);
    },true);
  }
  async export(format:'csv'|'xlsx'){
    const workspace=await this.repository.snapshot(),catalog=(await this.repository.state()).catalog;
    const accountRows:(string|number)[][]=[['ID','Name','Industry','Website','Status','Annual revenue','Currency','Aliases','Email domains','Notes','Updated at'],...workspace.accounts.map(account=>[account.id,account.name,account.industry,account.website,account.status??'draft',account.annualRevenue??'',account.currency??'',account.aliases?.join(';')??'',account.emailDomains?.join(';')??'',account.notes,account.updatedAt])];
    if(Buffer.byteLength(JSON.stringify(workspace))>8_000_000)throw new OperationError('OFE_EXPORT_SIZE','This workspace exceeds the 8 MB interactive export budget. Use an operator backup instead.',413);
    if(format==='csv')return{filename:'customers.csv',mimeType:'text/csv',base64:Buffer.from(accountRows.map(row=>row.map(csvCell).join(',')).join('\r\n')).toString('base64')};
    const sheet=(name:string,rows:(string|number)[][])=>{
      const data:SheetData=rows.map((row,index)=>row.map<Cell>(value=>({value,type:typeof value==='number'?Number:String,fontWeight:index===0?'bold':undefined})));
      return{sheet:name,data,columns:rows[0]?.map(()=>({width:24})),stickyRowsCount:1};
    };
    const bytes=await writeExcelFile([
      sheet('Customers',accountRows),
      sheet('Calls',[['ID','Customer ID','Title','Date','Type','Status','Minutes','Notes'],...workspace.engagements.map(call=>[call.id,call.accountId,call.title,call.date,catalogLabel(catalog,call.customKindId,call.kind),call.status??'completed',call.durationMinutes??0,call.notes])]),
      sheet('Opportunities',[['ID','Customer ID','Name','Stage','Amount','Currency','Close date','Next step'],...workspace.opportunities.map(row=>[row.id,row.accountId,row.name,catalogLabel(catalog,row.customStageId,row.stage),row.amount,row.currency,row.closeDate??'',row.nextStep])]),
      sheet('Next steps',[['ID','Customer ID','Title','Status','Due date'],...workspace.tasks.map(row=>[row.id,row.accountId??'',row.title,row.status,row.dueDate??''])]),
    ],{fontFamily:'Arial',fontSize:11}).toBuffer();
    return{filename:'customer-workbook.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',base64:bytes.toString('base64')};
  }
}
