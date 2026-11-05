import {z} from 'zod';

const name=z.string().trim().min(1).max(200);
const description=z.string().max(4000);
export const commercialDecimalSchema=z.string().regex(/^(?:0|[1-9]\d{0,14})(?:\.\d{1,12})?$/,'Use a nonnegative decimal with at most 15 whole and 12 fractional digits.');
export const commercialPriceSchema=z.discriminatedUnion('status',[
  z.object({status:z.literal('unknown')}).strict(),
  z.object({status:z.literal('negotiated')}).strict(),
  z.object({status:z.literal('known'),amount:commercialDecimalSchema,currency:z.string().regex(/^[A-Z]{3}$/,'Use a three-letter currency code.')}).strict(),
]);
export const licenseChargeSchema=z.object({
  basis:z.enum(['fixed','per-unit']),unit:z.string().trim().max(200),billingPeriod:z.string().trim().max(200),price:commercialPriceSchema,
}).strict().refine(value=>value.basis!=='per-unit'||Boolean(value.unit),'A per-unit license requires its licensed unit.').refine(value=>value.basis!=='fixed'||!value.unit,'Fixed charges do not have a per-license unit.');
export const usageMeterSchema=z.object({
  id:z.uuid(),name,unit:name,billingPeriod:z.string().trim().max(200),price:commercialPriceSchema,
  includedAllowance:commercialDecimalSchema.optional(),overage:commercialPriceSchema,notes:description,
}).strict();
export const pricingSchema=z.discriminatedUnion('model',[
  z.object({model:z.literal('unspecified'),notes:description}).strict(),
  z.object({model:z.literal('license'),license:licenseChargeSchema,notes:description}).strict(),
  z.object({model:z.literal('metered'),meters:z.array(usageMeterSchema).min(1).max(20),notes:description}).strict(),
  z.object({model:z.literal('hybrid'),license:licenseChargeSchema,meters:z.array(usageMeterSchema).min(1).max(20),notes:description}).strict(),
]);
export const planLimitSchema=z.object({
  id:z.uuid(),name,quantity:commercialDecimalSchema.optional(),unit:z.string().trim().max(200),unlimited:z.boolean(),notes:z.string().max(1000),
}).strict().refine(value=>!value.unlimited||value.quantity===undefined,'An unlimited limit cannot also have a numeric quantity.');
export const planAddOnSchema=z.object({id:z.uuid(),name,description,pricing:pricingSchema}).strict();
export const offeringPlanSchema=z.object({
  id:z.uuid(),name,description,features:z.array(z.string().trim().min(1).max(500)).max(50),
  limits:z.array(planLimitSchema).max(30),pricing:pricingSchema,addOns:z.array(planAddOnSchema).max(20),custom:z.boolean(),archived:z.boolean(),
}).strict();
export const offeringSchema=z.object({
  id:z.uuid(),name,kind:z.enum(['product','service']),description,capabilities:z.array(z.string().trim().min(1).max(500)).max(50),
  documentationUrls:z.array(z.url().max(2000).refine(value=>{const url=URL.parse(value);return Boolean(url&&['http:','https:'].includes(url.protocol)&&!url.username&&!url.password);},'Use an HTTP(S) documentation link without embedded credentials.')).max(20),
  plans:z.array(offeringPlanSchema).max(50),archived:z.boolean(),
}).strict();
export const companyProfileSchema=z.object({name:z.string().trim().max(200),description,positioning:description}).strict();
export const companyConfigurationBodySchema=z.object({profile:companyProfileSchema,offerings:z.array(offeringSchema).max(50)}).strict().superRefine((value,context)=>{
  if(new TextEncoder().encode(JSON.stringify(value)).length>65_536)context.addIssue({code:'custom',message:'Company configuration exceeds 64 KiB. Shorten descriptions or reduce the catalog; no data was truncated.'});
  const ids=new Set<string>();
  const add=(id:string)=>{if(ids.has(id))context.addIssue({code:'custom',message:'Give every offering, plan, add-on, limit and meter a unique ID.'});ids.add(id);};
  const pricing=(value:z.infer<typeof pricingSchema>)=>{if(value.model==='metered'||value.model==='hybrid')for(const meter of value.meters)add(meter.id);};
  for(const offering of value.offerings){
    add(offering.id);
    for(const plan of offering.plans){
      add(plan.id);pricing(plan.pricing);
      for(const limit of plan.limits)add(limit.id);
      for(const extra of plan.addOns){add(extra.id);pricing(extra.pricing);}
    }
  }
});
export const companyConfigurationStateSchema=z.object({version:z.number().int().nonnegative(),configuration:companyConfigurationBodySchema});
export const companyConfigurationMutationSchema=z.object({expectedVersion:z.number().int().nonnegative(),configuration:companyConfigurationBodySchema}).strict();
export type CompanyConfiguration=z.infer<typeof companyConfigurationBodySchema>;
export type CompanyConfigurationState=z.infer<typeof companyConfigurationStateSchema>;
export type Offering=z.infer<typeof offeringSchema>;
export type OfferingPlan=z.infer<typeof offeringPlanSchema>;
export type Pricing=z.infer<typeof pricingSchema>;
export type CommercialPrice=z.infer<typeof commercialPriceSchema>;
export function emptyCompanyConfiguration():CompanyConfigurationState{
  return{version:0,configuration:{profile:{name:'',description:'',positioning:''},offerings:[]}};
}

export const topicDataSchema=z.object({name,description,position:z.number().int().min(0).max(10_000).default(0),retired:z.boolean().default(false)}).strict();
export const topicOrderSchema=z.object({topics:z.array(z.object({id:z.uuid(),expectedVersion:z.number().int().positive()}).strict()).max(1000)}).strict().refine(value=>new Set(value.topics.map(topic=>topic.id)).size===value.topics.length,'Choose each topic once.');
export function callTopicKey(call:{topicId?:string|null;topic?:string}):string{
  return call.topicId?`configured:${call.topicId}`:call.topic?`legacy:${call.topic}`:'unclassified';
}
export const topicFilterSchema=z.string().max(220).refine(value=>value==='unclassified'||value.startsWith('legacy:')&&value.length>7||value.startsWith('configured:')&&z.uuid().safeParse(value.slice(11)).success,'Choose a configured, legacy or unclassified topic filter.');
