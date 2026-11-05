import { packager } from '@electron/packager';
import {readFile,copyFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {nativePackagePolicy} from './lib/native-package-policy.ts';

const { version } = JSON.parse(await readFile('node_modules/electron/package.json', 'utf8'));
const release=await nativePackagePolicy(process.env,process.platform,process.arch);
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
  ...(release.signed?release.signing:{}),
  afterCopy:[async({buildPath})=>{
    await copyFile(resolve('LICENSE'),join(buildPath,'LICENSE'));
    if(release.signed){const directory=join(buildPath,'assets','updates');await mkdir(directory,{recursive:true});await writeFile(join(directory,'policy.json'),JSON.stringify(release.policy));await writeFile(join(directory,'root.json'),release.rootBytes);}
  }],
  ignore: (path) => path !== '' &&
    !/^\/(?:dist(?:\/|$)|assets(?:\/|$)|node_modules(?:\/|$)|package\.json$|LICENSE$)/.test(path),
});
console.log(`Packaged app: ${paths.join(', ')}`);
if(release.signed&&process.platform==='darwin'){
  const identity=process.env.OFE_MAC_SIGN_IDENTITY,profile=process.env.OFE_NOTARY_KEYCHAIN_PROFILE,appVersion=JSON.parse(await readFile('apps/desktop/package.json','utf8')).version;
  for(const path of paths){
    const artifact=resolve('release',`open-field-engineer-${appVersion}-darwin-${process.arch}.dmg`);
    execFileSync('/usr/bin/hdiutil',['create','-quiet','-volname','Open Field Engineer','-format','UDZO','-srcfolder',join(path,'Open Field Engineer.app'),artifact],{stdio:['ignore','pipe','pipe']});
    execFileSync('/usr/bin/codesign',['--sign',identity,'--timestamp',artifact],{stdio:['ignore','pipe','pipe']});
    execFileSync('/usr/bin/xcrun',['notarytool','submit',artifact,'--keychain-profile',profile,'--wait'],{stdio:['ignore','pipe','pipe']});
    execFileSync('/usr/bin/xcrun',['stapler','staple',artifact],{stdio:['ignore','pipe','pipe']});
    execFileSync('/usr/bin/codesign',['--verify','--strict',artifact],{stdio:['ignore','pipe','pipe']});
    execFileSync('/usr/sbin/spctl',['--assess','--type','open','--context','context:primary-signature',artifact],{stdio:['ignore','pipe','pipe']});
    console.log(`Signed/notarized installer: ${artifact}`);
  }
}
