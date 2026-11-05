import {z} from 'zod';
import {accountFields} from './index.js';

export const customerImportColumns=['name','industry','website','notes','status','aliases','emailDomains','annualRevenue','currency'] as const;
export const customerImportFileSchema=z.object({filename:z.string().min(1).max(200).regex(/\.csv$/i),base64:z.string().min(1).max(10_666_672)}).strict();
export const customerImportMappingSchema=z.partialRecord(z.enum(customerImportColumns),z.string().min(1).max(200)).refine(value=>Boolean(value.name),'Map the customer name column.');
export const customerImportFieldsSchema=accountFields.pick({name:true,industry:true,website:true,notes:true,status:true,customStatusId:true,aliases:true,emailDomains:true,annualRevenue:true,currency:true}).partial().required({name:true});
export const customerImportPreviewSchema=z.object({
  id:z.uuid(),revision:z.number().int().nonnegative(),expiresAt:z.iso.datetime(),
  rows:z.array(z.object({index:z.number().int().nonnegative(),fields:customerImportFieldsSchema,candidates:z.array(z.object({id:z.uuid(),name:z.string()})),duplicateInFile:z.boolean()})).max(1000),
});
export const customerExportSchema=z.object({filename:z.string(),mimeType:z.string(),base64:z.string()});
