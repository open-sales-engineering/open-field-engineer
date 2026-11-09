import {z} from 'zod';
import manifest from '../package.json' with {type:'json'};

export const appVersionSchema=z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/).max(100).refine(value=>{
  const plain=value.split('+')[0]!,separator=plain.indexOf('-');
  return separator<0||plain.slice(separator+1).split('.').every(part=>!/^\d+$/.test(part)||part==='0'||!part.startsWith('0'));
},'Numeric prerelease identifiers cannot have leading zeroes.');
export const APP_VERSION=appVersionSchema.parse(manifest.version);
export function versionParts(value:string){
  const plain=appVersionSchema.parse(value).split('+')[0]!,separator=plain.indexOf('-');
  return{core:(separator<0?plain:plain.slice(0,separator)).split('.').map(part=>BigInt(part)),pre:separator<0?undefined:plain.slice(separator+1).split('.')};
}
export function compareAppVersions(first:string,second:string){
  const a=versionParts(first),b=versionParts(second);
  for(let index=0;index<3;index++){const left=a.core[index]!,right=b.core[index]!;if(left!==right)return left<right?-1:1;}
  if(a.pre===undefined&&b.pre===undefined)return 0;
  if(a.pre===undefined)return 1;if(b.pre===undefined)return-1;
  for(let index=0;index<Math.max(a.pre.length,b.pre.length);index++){
    const left=a.pre[index],right=b.pre[index];if(left===right)continue;
    if(left===undefined)return-1;if(right===undefined)return 1;
    const numericLeft=/^\d+$/.test(left),numericRight=/^\d+$/.test(right);
    if(numericLeft&&numericRight)return BigInt(left)<BigInt(right)?-1:1;
    if(numericLeft!==numericRight)return numericLeft?-1:1;
    return left<right?-1:1;
  }
  return 0;
}
