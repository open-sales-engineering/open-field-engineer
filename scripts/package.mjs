import { packager } from '@electron/packager';
import {readFile,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';

const { version } = JSON.parse(await readFile('node_modules/electron/package.json', 'utf8'));
const paths = await packager({
  dir: 'apps/desktop',
  out: 'release',
  name: 'Open Field Engineer',
  executableName: 'open-field-engineer',
  appBundleId: 'org.opensalesengineering.fieldengineer',
  appCategoryType: 'public.app-category.productivity',
  ...(process.platform==='darwin'
    ?{extendInfo:{CFBundleIconFile:'sunflower.icns'},extraResource:resolve('apps/desktop/assets/sunflower.icns')}
    :{icon:resolve(`apps/desktop/assets/sunflower.${process.platform==='win32'?'ico':'png'}`)}),
  electronVersion: version,
  asar: true,
  overwrite: true,
  prune: true,
  afterCopy:[async({buildPath})=>{await copyFile(resolve('LICENSE'),join(buildPath,'LICENSE'));}],
  ignore: (path) => path !== '' &&
    !/^\/(?:dist(?:\/|$)|assets(?:\/|$)|node_modules(?:\/|$)|package\.json$|LICENSE$)/.test(path),
});
console.log(`Packaged app: ${paths.join(', ')}`);
