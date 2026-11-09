import * as standard from 'node:fs';
import * as promises from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';

function physicalFileSystem():typeof standard{
  if(!process.versions.electron)return standard;
  const require=createRequire(join(process.cwd(),'.ofe-native-filesystem.cjs'));
  const original:typeof standard=require('original-fs');
  if(typeof original.openSync!=='function'||typeof original.promises?.open!=='function')throw new Error('[OFE_UPDATE_FILESYSTEM] The native physical filesystem is unavailable; no virtual-archive fallback was used.');
  return original;
}
// Updaters must handle physical app.asar bytes without changing Electron's global virtual-filesystem policy.
export const physicalFs=physicalFileSystem();
export const physicalFsPromises=process.versions.electron?physicalFs.promises:promises;
