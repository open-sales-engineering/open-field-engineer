import {z} from 'zod';

export const viewKeys=['overview','assistant','accounts','pipeline','engagements','demos','tickets','feedback','releases','reminders','daily','week','career','vault','followups','rfi','memory','events','cfp','tasks','drafts','runs','discovery','settings'] as const;
export const viewKeySchema=z.enum(viewKeys);
export interface FeatureDefinition{id:typeof viewKeys[number];maturity:'graduated'|'experimental';enabledByDefault:boolean}
export const featureDefinitions:Record<typeof viewKeys[number],Omit<FeatureDefinition,'id'>>={
  overview:{maturity:'graduated',enabledByDefault:true},
  assistant:{maturity:'graduated',enabledByDefault:true},
  accounts:{maturity:'graduated',enabledByDefault:true},
  pipeline:{maturity:'graduated',enabledByDefault:true},
  engagements:{maturity:'graduated',enabledByDefault:true},
  demos:{maturity:'graduated',enabledByDefault:true},
  tickets:{maturity:'graduated',enabledByDefault:true},
  feedback:{maturity:'graduated',enabledByDefault:true},
  releases:{maturity:'graduated',enabledByDefault:true},
  reminders:{maturity:'graduated',enabledByDefault:true},
  daily:{maturity:'graduated',enabledByDefault:true},
  week:{maturity:'graduated',enabledByDefault:true},
  career:{maturity:'graduated',enabledByDefault:true},
  vault:{maturity:'graduated',enabledByDefault:true},
  followups:{maturity:'graduated',enabledByDefault:true},
  rfi:{maturity:'graduated',enabledByDefault:true},
  memory:{maturity:'graduated',enabledByDefault:true},
  events:{maturity:'graduated',enabledByDefault:true},
  cfp:{maturity:'graduated',enabledByDefault:true},
  tasks:{maturity:'graduated',enabledByDefault:true},
  drafts:{maturity:'graduated',enabledByDefault:true},
  runs:{maturity:'graduated',enabledByDefault:true},
  discovery:{maturity:'graduated',enabledByDefault:true},
  settings:{maturity:'graduated',enabledByDefault:true},
};
export const personaIds=['field-engineer','customer-engineer','forward-deployed-engineer','customer-success','support-engineer','software-engineer','product-manager'] as const;
export const personaSchema=z.enum(personaIds);
export type Persona=z.infer<typeof personaSchema>;
export const shortcutActions=['accounts','assistant','settings','notifications','tour'] as const;
const shortcut=z.string().max(80).refine(value=>{
  if(value==='')return true;
  const parts=value.split('+');const key=parts.pop();
  return /^(?:(?:Ctrl|Meta|Alt|Shift)\+)+[A-Z0-9,./]$/.test(value)&&new Set(parts).size===parts.length&&parts.some(value=>['Ctrl','Meta','Alt'].includes(value))&&!(parts.some(value=>['Ctrl','Meta'].includes(value))&&/^[WQRTLNPF]$/.test(key??''));
},'Use a modified shortcut such as Alt+Shift+C, not a reserved browser/OS shortcut.').transform(value=>{
  if(!value)return value;const parts=value.split('+');const key=parts.pop()!;
  return [...['Ctrl','Meta','Alt','Shift'].filter(modifier=>parts.includes(modifier)),key].join('+');
});
export const uiPreferencesSchema=z.object({
  persona:personaSchema.default('field-engineer'),
  enableAllFeatures:z.boolean().default(false),
  experimentalFeatures:z.array(viewKeySchema).max(viewKeys.length).default([]),
  navigation:z.object({
    groups:z.array(z.object({id:z.string().regex(/^[a-z][a-z0-9-]{0,40}$/),label:z.string().trim().min(1).max(80),order:z.number().int().min(0).max(1000)}).strict()).max(20).default([]),
    items:z.partialRecord(viewKeySchema,z.object({label:z.string().trim().max(80).optional(),group:z.string().max(50).optional(),hidden:z.boolean().optional(),order:z.number().int().min(0).max(1000).optional()}).strict()).default({}),
  }).default({groups:[],items:{}}),
  shortcuts:z.partialRecord(z.enum(shortcutActions),shortcut).default({}),
  onboarding:z.object({step:z.number().int().min(0).max(3),completed:z.boolean()}).default({step:0,completed:false}),
  tour:z.object({step:z.number().int().min(0).max(4),completed:z.boolean()}).default({step:0,completed:false}),
  toastSeconds:z.number().int().min(0).max(120).default(0),
}).superRefine((value,context)=>{
  if(new Set(value.navigation.groups.map(group=>group.id)).size!==value.navigation.groups.length)context.addIssue({code:'custom',path:['navigation','groups'],message:'Give each navigation group a unique ID.'});
  const groups=new Set(['','customers','product','my-work','events','meta',...value.navigation.groups.map(group=>group.id)]);
  if(Object.values(value.navigation.items).some(item=>item?.group!==undefined&&!groups.has(item.group)))context.addIssue({code:'custom',path:['navigation','items'],message:'Choose an existing navigation group.'});
  if(['overview','assistant','settings'].some(page=>value.navigation.items[viewKeySchema.parse(page)]?.hidden))context.addIssue({code:'custom',path:['navigation','items'],message:'Overview, Chat and Settings must remain accessible.'});
  const keys=Object.values(value.shortcuts).filter(Boolean);
  if(new Set(keys).size!==keys.length)context.addIssue({code:'custom',path:['shortcuts'],message:'Assign a shortcut only once.'});
});
export type UiPreferences=z.infer<typeof uiPreferencesSchema>;
export function isFeatureEnabled(feature:FeatureDefinition,settings:Pick<UiPreferences,'enableAllFeatures'|'experimentalFeatures'>){
  const optedIn=settings.experimentalFeatures.includes(feature.id);
  return feature.maturity==='experimental'?optedIn:settings.enableAllFeatures||optedIn||feature.enabledByDefault;
}
export function isViewEnabled(id:typeof viewKeys[number],settings:Pick<UiPreferences,'enableAllFeatures'|'experimentalFeatures'>){
  return isFeatureEnabled({id,...featureDefinitions[id]},settings);
}
export const uiExperienceSchema=z.object({settings:uiPreferencesSchema,version:z.number().int().nonnegative()});
export type UiExperience=z.infer<typeof uiExperienceSchema>;
export const notificationInputSchema=z.object({
  code:z.string().regex(/^[A-Z][A-Z0-9_]{0,100}$/),level:z.enum(['info','warning','error']),message:z.string().min(1).max(4000),view:viewKeySchema.optional(),requestId:z.string().max(100).optional(),groupKey:z.string().min(1).max(200).optional(),
}).strict();
export const notificationSchema=notificationInputSchema.extend({id:z.uuid(),count:z.number().int().positive(),read:z.boolean(),dismissed:z.boolean(),createdAt:z.iso.datetime(),updatedAt:z.iso.datetime()});
