import {readFile,writeFile} from 'node:fs/promises';
import {connectorDirectory,connectorTiers} from '@ofe/contracts';

const file=new URL('../docs/connector-directory.md',import.meta.url);
const start='<!-- directory:start -->',end='<!-- directory:end -->';
const signIn={dynamic:'Automatic',registered:'Registered client',token:'Token'};
const tables=Object.entries(connectorTiers).map(([tier,label])=>[
  `### ${label}`,'','| Service | Category | Endpoint | Sign-in |','| --- | --- | --- | --- |',
  ...connectorDirectory.filter(entry=>entry.tier===Number(tier)).map(entry=>`| ${entry.docsUrl?`[${entry.name}](${entry.docsUrl})`:entry.name} | ${entry.category} | \`${entry.url}\`${entry.variants?` (+${entry.variants.length-1} more)`:''} | ${entry.authentication.map(mode=>signIn[mode]).join(', ')} |`),
].join('\n')).join('\n\n');
const current=await readFile(file,'utf8');
const from=current.indexOf(start),to=current.indexOf(end);
if(from<0||to<from)throw new Error('docs/connector-directory.md lost its directory markers.');
const next=`${current.slice(0,from+start.length)}\n${tables}\n${current.slice(to)}`;
if(process.argv.includes('--check')){
  if(next!==current){console.error('docs/connector-directory.md is stale. Run node scripts/connector-directory-doc.mjs.');process.exit(1);}
  console.info('docs/connector-directory.md matches the connector directory.');
}else{await writeFile(file,next);console.info('Updated docs/connector-directory.md.');}
