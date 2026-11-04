import {z} from 'zod';
export const desktopPreferencesSchema=z.object({
  tray:z.boolean(),closeToTray:z.boolean(),launchAtLogin:z.boolean(),
}).strict().refine(value=>!value.closeToTray||value.tray,'Close-to-tray requires a working tray entry.');
export const desktopPreferencesStateSchema=z.object({
  version:z.number().int().nonnegative(),settings:desktopPreferencesSchema,
  launchSupported:z.boolean(),launchObserved:z.boolean().nullable(),support:z.string(),
}).strict();
export const desktopPreferencesInputSchema=z.object({expectedVersion:z.number().int().nonnegative(),settings:desktopPreferencesSchema,confirmed:z.literal(true)}).strict();
export type DesktopPreferences=z.infer<typeof desktopPreferencesSchema>;
