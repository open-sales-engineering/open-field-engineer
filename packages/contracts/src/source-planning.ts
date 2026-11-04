import {z} from 'zod';

export const sourceSelectionSchema=z.enum(['semantic','explicit','all','none']);
export const chatSourcePlanSchema=z.object({
  jobId:z.uuid(),mode:sourceSelectionSchema,status:z.enum(['pending','planned']),
  selected:z.array(z.object({id:z.uuid(),label:z.string(),reason:z.string()})).max(20),
  excluded:z.array(z.object({id:z.uuid(),label:z.string(),reason:z.string()})).max(100),
  coverage:z.string(),modelSteps:z.number().int().min(0).max(1),plannedAt:z.iso.datetime().optional(),
});
