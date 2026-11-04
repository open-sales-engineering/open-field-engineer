import {readFile,writeFile,mkdir,stat,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {zipSync,unzipSync,strToU8} from 'fflate';
import {getDocumentProxy,extractText} from 'unpdf';

const root=resolve('docs/ui-evidence');
const output=resolve(process.argv[2]??'artifacts/functionality-coverage');
const inventory=JSON.parse(await readFile(join(root,'capability-inventory.json'),'utf8'));
const evidence=JSON.parse(await readFile(join(root,'screenshots.json'),'utf8'));
const validation=JSON.parse(await readFile(join(root,'capture-validation.json'),'utf8'));
const context=JSON.parse(await readFile(join(root,'capture-context.json'),'utf8'));
const captures=evidence.captures;
const labels={full:'Full',partial:'Partial',missing:'Missing',excluded:'Excluded'};
const rows=inventory.families.flatMap(family=>family.items.map(item=>({id:`${family.id}-${item[0]}`,family:family.name,capability:item[1],status:item[2],detail:item[3],screens:family.screens,code:family.code})));
const assignmentExcluded=new Set(inventory.assignmentExcluded??[]);
const inScope=rows.filter(row=>row.status!=='excluded'&&!assignmentExcluded.has(row.id)).length;
const baselineIds=inventory.baseline?.inScopeGapIds??[];
if(new Set(baselineIds).size!==baselineIds.length||baselineIds.some(id=>!rows.some(row=>row.id===id)||assignmentExcluded.has(id)))throw new Error('Baseline assignment IDs are missing, duplicated or excluded.');
const resolvedGaps=rows.filter(row=>baselineIds.includes(row.id)&&row.status==='full').length;
const remainingGaps=baselineIds.length-resolvedGaps;
const counts=Object.fromEntries(Object.keys(labels).map(status=>[status,rows.filter(row=>row.status===status).length]));
const total=rows.length;
if(Object.values(counts).reduce((sum,value)=>sum+value,0)!==total)throw new Error('Coverage totals do not reconcile.');
if(new Set(rows.map(row=>row.id)).size!==rows.length)throw new Error('Duplicate capability IDs.');
if(new Set(captures.map(capture=>capture.id)).size!==captures.length)throw new Error('Duplicate screenshot IDs.');
if(!context.synthetic||context.liveTenantsAccessed||!evidence.synthetic||validation.uncaughtPageErrors||validation.liveExternalRequests)throw new Error('Evidence must use error-free synthetic fixtures and no live tenant access.');
if(validation.nativeUncaughtPageErrors||validation.nativeLiveExternalRequests||validation.updateUncaughtPageErrors||validation.updateLiveExternalRequests||validation.operatorUncaughtPageErrors||validation.operatorLiveExternalRequests)throw new Error('Native, update and operator-adapter evidence must also remain error-free and synthetic.');
if(context.codeCommit!==inventory.applicationCommit)throw new Error('The inventory and captured application snapshots do not match.');
const byId=new Map(captures.map(capture=>[capture.id,capture]));
for(const id of [...rows.flatMap(row=>row.screens),...inventory.enhancements.flatMap(row=>row[2])])if(!byId.has(id))throw new Error(`Missing screenshot evidence: ${id}`);
for(const file of [...new Set(rows.flatMap(row=>row.code)),...inventory.enhancements.map(row=>row[3])])await stat(resolve(file));
await mkdir(output,{recursive:true});
const images=new Map();
for(const capture of captures){
  if(!/^[A-Za-z0-9_-]+\.png$/.test(capture.file))throw new Error('Invalid screenshot path.');
  const image=await readFile(join(root,'screenshots',capture.file));
  if(image.toString('hex',0,8)!=='89504e470d0a1a0a'||image.readUInt32BE(16)<250||image.readUInt32BE(20)<90)throw new Error(`Invalid/empty screenshot: ${capture.file}`);
  images.set(capture.file,image);
}
const files=(await readdir(join(root,'screenshots'))).filter(name=>name.endsWith('.png'));
if(files.length!==captures.length||files.some(name=>!images.has(name)))throw new Error('Screenshot directory and evidence manifest differ.');
const summary={
  applicationVersion:inventory.applicationVersion,applicationCommit:inventory.applicationCommit,referenceVersion:inventory.referenceVersion,
  generatedAt:new Date().toISOString(),referenceCapabilities:total,...counts,inScope,
  assignmentExcluded:[...assignmentExcluded],baselineGapBundles:baselineIds.length,resolvedGapBundles:resolvedGaps,remainingGapBundles:remainingGaps,
  enhancements:inventory.enhancements.length,uiDestinations:validation.pages,operatorDestinations:validation.operatorDestinations??0,screenshots:captures.length,
  synthetic:true,liveExternalRequests:0,uncaughtPageErrors:0,
};
const gapNotes=inventory.families.flatMap(family=>{
  const gaps=family.items.filter(item=>['partial','missing'].includes(item[2])&&!assignmentExcluded.has(`${family.id}-${item[0]}`));
  return gaps.length?[`${family.name}: ${gaps.map(item=>`${family.id}-${item[0]} (${labels[item[2]]}) ${item[1]}`).join('; ')}.`]:[];
});
const esc=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const md=value=>String(value).replaceAll('|','\\|').replaceAll('\n',' ');
const familyCounts=inventory.families.map(family=>({id:family.id,name:family.name,total:family.items.length,...Object.fromEntries(Object.keys(labels).map(status=>[status,family.items.filter(item=>item[2]===status).length]))}));
function markdown(prefix){
  const links=ids=>ids.map(id=>`[${id}](${prefix}${byId.get(id).file})`).join(', ')||'No UI equivalent';
  return`# Functionality coverage and UI evidence

Open Field Engineer ${inventory.applicationVersion} / code snapshot \`${inventory.applicationCommit}\`.
Reference functional contract: local desktop reference ${inventory.referenceVersion}, reviewed read-only.
Generated ${summary.generatedAt.slice(0,10)}. This report is independently written in provider-neutral terms.

## Result

**This is not 1:1 parity.** ${counts.full} full, ${counts.partial} partial, ${counts.missing} missing and ${counts.excluded} intentionally excluded capability bundles total **${total}** reference bundles. ${inventory.enhancements.length} independent enhancements are reported separately and do not inflate reference coverage.

The implementation assignment excludes **${[...assignmentExcluded].join(', ')} (dashboard widget/layout customization)** in addition to the six organization-specific exclusions. Of the original ${baselineIds.length} in-scope partial/missing bundles, ${resolvedGaps} are now full and ${remainingGaps} remain partial/missing. The matrix states those remaining differences explicitly; generic connectors, fixture-only tenancy and visible menus are not completion claims.

| Classification | Count |
| --- | ---: |
| Full equivalents | ${counts.full} |
| Partial foundations | ${counts.partial} |
| Missing equivalents | ${counts.missing} |
| Intentionally excluded assumptions | ${counts.excluded} |
| Reference inventory total | ${total} |
| In-scope reference bundles | ${inScope} |
| Outside this assignment, still classified in the reference inventory | ${assignmentExcluded.size} |
| Original in-scope gap bundles | ${baselineIds.length} |
| Resolved original gap bundles | ${resolvedGaps} |
| Remaining original gap bundles | ${remainingGaps} |
| New/extended capabilities, separate from the denominator | ${inventory.enhancements.length} |
| Captured UI surfaces | ${captures.length} |
| App destinations represented | ${validation.pages} |
| Separate privileged operator destination | ${validation.operatorDestinations??0} |

## Method and evidence limits

${inventory.scope}

Each row counts one independently reviewable user outcome or closely related control bundle, not every implementation detail. Full means an equivalent outcome, not identical architecture or pixels. Partial is never treated as full. No weighted percentage or invented overall completion score is used. Missing and intentionally omitted features have no fabricated screenshot.

The reference inventory covers its documented feature families and visible feature registry. It is not a certification of the reference build or a mathematically exhaustive count of all source functions. Private source text, identifiers, prompts and assets are not included. The independent app was inspected directly, including gaps where backend support has no equivalent UI.

All ${captures.length} PNGs come from running production web/native/operator builds with isolated synthetic database/model/source fixtures. Every current app destination is represented, with significant nested editors, review dialogs and configuration surfaces. The ${validation.operatorDestinations??0} separate operator destination is not ordinary workspace/admin access. There were zero uncaught page errors and zero live external tenant requests. Calendar/native-OS/Linux/Compose responses use explicit transport adapters, not live vendor sign-in, actual signing or a real encrypted-host deployment. Screenshots prove rendered states and controls, not production tenancy, licensing or every behavioral edge case.

## Neutrality check

First-party tracked source, documentation and generated report text were checked for inherited private-project/process references and company-affiliation claims. An obsolete repository-specific test string was replaced with a neutral preset-shape assertion. The project remains independently authored and provider-neutral. Optional issue/service integrations, public API documentation, hosting URLs and required dependency/license metadata are not assertions of affiliation. No reference implementation code, prompts, screenshots or private catalogs are redistributed.

## Largest remaining gaps

${gapNotes.length?gapNotes.map(note=>`- ${note}`).join('\n'):'No partial/missing bundles remain within the confirmed implementation scope. Dashboard customization (UX-02) and the six organization-specific exclusions remain outside it.'}

## Coverage by family

| Family | Full | Partial | Missing | Excluded | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
${familyCounts.map(family=>`| ${md(family.name)} | ${family.full} | ${family.partial} | ${family.missing} | ${family.excluded} | ${family.total} |`).join('\n')}

## Classification definitions

${Object.entries(inventory.statuses).map(([key,value])=>`- **${labels[key]}:** ${value}`).join('\n')}

${inventory.families.map(family=>`## ${family.id}: ${family.name}

Independent-app source evidence: ${family.code.map(file=>`\`${file}\``).join(', ')}.

UI evidence: ${links(family.screens)}.

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
${family.items.map(item=>`| ${family.id}-${item[0]} | ${md(item[1])} | ${labels[item[2]]} | ${md(item[3])} |`).join('\n')}
`).join('\n')}
## Independent additions and extensions

These are not counted as reference equivalents.

| ID | Added/extended capability | UI evidence | Source evidence |
| --- | --- | --- | --- |
${inventory.enhancements.map(row=>`| ${row[0]} | ${md(row[1])} | ${links(row[2])} | \`${row[3]}\` |`).join('\n')}

## Screenshot index

Full-size PNGs are supplied in the gallery and archive. Related actions can share one surface; a screenshot is not an extra capability count.

| Screenshot | Destination | Surface |
| --- | --- | --- |
${captures.map(capture=>`| [${capture.id}](${prefix}${capture.file}) | ${capture.page} | ${md(capture.title)} |`).join('\n')}

## Reproduce the evidence

\`\`\`sh
npm run build
OFE_CAPTURE_UI_GALLERY=1 npm run test:browser -- tests/browser/ui-gallery.spec.ts --workers=1
OFE_CAPTURE_NATIVE_GALLERY=1 npm run test:desktop -- tests/desktop/native-files.spec.ts
OFE_CAPTURE_NATIVE_CUSTODY=1 npm run test:desktop -- tests/desktop/custody.spec.ts
OFE_CAPTURE_UPDATES_GALLERY=1 npm run test:browser -- tests/browser/native-updates.spec.ts
OFE_CAPTURE_OPERATOR_GALLERY=1 npm run test:browser -- tests/browser/operator-recovery.spec.ts
node scripts/build-coverage-report.mjs
\`\`\`

The capture refuses live external source requests, creates disposable local fixtures and never opens a real user profile. Configure the existing local PostgreSQL test setup first. Normal regression runs skip the opt-in gallery; they do not depend on documentation capture. The report builder checks row totals, source/evidence references, PNG dimensions, PDF text and archive contents.
`;
}
const reportMarkdown=markdown('ui-evidence/screenshots/');
const screenLinks=ids=>ids.map(id=>`<a href="#${esc(id)}">${esc(id)}</a>`).join(', ')||'<span class="muted">No UI equivalent</span>';
function html(inline=false){
  const image=capture=>inline?`data:image/png;base64,${images.get(capture.file).toString('base64')}`:`screenshots/${capture.file}`;
  return`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'"><title>Open Field Engineer - Functionality coverage and UI evidence</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f6f8;color:#243746;font:15px/1.55 system-ui,-apple-system,sans-serif}main{max-width:1240px;margin:auto;padding:42px 28px}h1{font-size:36px;line-height:1.15;letter-spacing:-1px;margin:12px 0 18px}h2{font-size:25px;margin:38px 0 16px}h3{font-size:18px;margin:24px 0 10px}p{max-width:1050px}.eyebrow{font-size:12px;color:#087e86;font-weight:700;letter-spacing:1px;text-transform:uppercase}.lead{font-size:19px;max-width:960px}.notice{background:#e8f4f4;border-left:5px solid #087e86;padding:18px 22px}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:26px 0}.metric{background:white;border:1px solid #d5e0e5;border-radius:8px;padding:20px}.metric strong{font-size:34px;display:block}.metric span{font-size:13px}.muted{color:#536b7d}a{color:#087e86;text-underline-offset:3px}table{border-collapse:collapse;width:100%;margin:16px 0 28px;font-size:13px;background:white}th,td{text-align:left;vertical-align:top;padding:10px 12px;border:1px solid #d5e0e5}thead th{background:#e8f0f3}td:first-child{white-space:nowrap}code{font:12px ui-monospace,monospace;overflow-wrap:anywhere}.status{white-space:nowrap;font-weight:700}.full{color:#12683d}.partial{color:#8a5708}.missing{color:#a5363b}.excluded{color:#536b7d}.evidence{font-size:12px;overflow-wrap:anywhere}.family{scroll-margin-top:15px}.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.capture{margin:0;background:white;border:1px solid #d5e0e5;border-radius:8px;overflow:hidden;break-inside:avoid}.capture img{display:block;width:100%;height:330px;object-fit:contain;object-position:top;background:#e8f0f3}.capture figcaption{padding:14px 18px}.capture strong{display:block;font-size:13px}.capture small{color:#536b7d}.toc{display:flex;flex-wrap:wrap;gap:8px 18px;margin:20px 0}.intro{border-bottom:2px solid #087e86;padding-bottom:24px}.source-list{font-size:12px;color:#536b7d}li{margin:7px 0}.report-note{font-size:12px}.summary-table td{white-space:normal}footer{margin-top:40px;border-top:1px solid #d5e0e5;padding-top:18px;color:#536b7d;font-size:12px}
@media(max-width:800px){.metrics{grid-template-columns:repeat(2,1fr)}.gallery{grid-template-columns:1fr}main{padding:24px 15px}table{font-size:11px}th,td{padding:7px}h1{font-size:29px}}
@media print{@page{size:A4;margin:16mm 13mm}body{background:white;font-size:9.5pt;line-height:1.35}main{padding:0;max-width:none}h1{font-size:26pt}h2{font-size:16pt;margin:20pt 0 9pt;break-after:avoid}h3{break-after:avoid}table{font-size:8pt;margin:8pt 0 16pt}thead{display:table-header-group}tr{break-inside:avoid}th,td{padding:6pt}code,.source-list,.evidence{font-size:7.5pt}.metrics{gap:7pt}.metric{padding:10pt}.metric strong{font-size:24pt}.lead{font-size:12pt}.toc{display:none}.gallery{display:block;columns:2;column-gap:10pt}.capture{display:inline-block;width:100%;margin:0 0 12pt;border-radius:0}.capture img{height:170pt}.capture figcaption{padding:6pt}.capture strong{font-size:8pt}.capture small{font-size:7pt}.report-note{font-size:8pt}.family{break-before:auto}a{color:#087e86;text-decoration:none}.notice{padding:10pt}.source-list{overflow-wrap:anywhere}}
</style></head><body><main>
<header class="intro"><span class="eyebrow">Open Field Engineer / Evidence dossier</span><h1>Functionality coverage<br>and complete UI evidence</h1><p class="lead">An independent capability-by-capability comparison, with ${captures.length} synthetic screenshots covering all ${validation.pages} app destinations and their significant workflow/configuration surfaces.</p><p class="muted">Application ${esc(inventory.applicationVersion)} / code ${esc(inventory.applicationCommit.slice(0,8))} / reference contract ${esc(inventory.referenceVersion)} / ${esc(summary.generatedAt.slice(0,10))}</p></header>
<div class="metrics">${[['Full equivalents',counts.full],['Partial foundations',counts.partial],['Missing equivalents',counts.missing],['Intentionally excluded',counts.excluded]].map(([label,count])=>`<div class="metric"><strong>${count}</strong><span>${label}</span></div>`).join('')}</div>
<div class="notice"><strong>Not 1:1 parity.</strong> ${counts.full} + ${counts.partial} + ${counts.missing} + ${counts.excluded} = ${total} audited reference bundles. The ${inventory.enhancements.length} additions are separate. Dashboard customization (${[...assignmentExcluded].map(esc).join(', ')}) is outside this assignment, not counted as implemented. Of ${baselineIds.length} original in-scope gaps, ${resolvedGaps} are full and ${remainingGaps} remain partial/missing. A page, connector or screenshot is not counted as a completed workflow.</div>
<nav class="toc" aria-label="Report contents"><a href="#method">Method</a><a href="#gaps">Largest gaps</a><a href="#families">Family totals</a><a href="#matrix">Complete matrix</a><a href="#additions">Additions</a><a href="#gallery">Screenshots</a></nav>
<section id="method"><h2>Method and scope</h2><p>${esc(inventory.scope)}</p><p>Each row is a reviewable user outcome or related control bundle. Full is an implemented equivalent, partial is not full, missing has no dedicated equivalent, and excluded is intentionally organization-specific. Counts are not an exhaustive source-function census or a certification of the reference build. No weighted completion percentage is invented.</p><p>The app was inspected directly, including backend-only support without matching UI. All screenshots use production web/native/operator builds with disposable synthetic account/model/source fixtures. The ${validation.operatorDestinations??0} separate operator destination is not ordinary workspace/admin access. There were zero uncaught page errors and zero live external tenant requests. Calendar/native-OS/Linux/Compose responses use explicit transport adapters, not live vendor sign-in, actual signing or a real encrypted-host deployment. Screenshots prove rendered controls/states, not live permissions, licensing or every edge case.</p><h3>Neutrality and redistribution</h3><p>First-party source, docs and generated text were checked for private-project/process references and affiliation claims. One obsolete repository-specific test string was removed. Optional public service/issue integration and hosting/dependency metadata do not imply affiliation. No reference source, prompts, screenshots or private catalogs are redistributed.</p><p class="report-note">Independent-app source files are listed per family. Full-size screenshots, the exact classification inventory, machine-readable counts and CSV are included in the archive. Missing/excluded features have no simulated UI image.</p></section>
<section id="gaps"><h2>Largest remaining gaps</h2>${gapNotes.length?`<ul>${gapNotes.map(note=>`<li>${esc(note)}</li>`).join('')}</ul>`:'<p>No partial/missing bundles remain within the confirmed implementation scope. Dashboard customization (UX-02) and the six organization-specific exclusions remain outside it.</p>'}</section>
<section id="families"><h2>Coverage by family</h2><table class="summary-table"><thead><tr><th>Family</th><th>Full</th><th>Partial</th><th>Missing</th><th>Excluded</th><th>Total</th></tr></thead><tbody>${familyCounts.map(family=>`<tr><td><a href="#family-${family.id}">${esc(family.name)}</a></td><td>${family.full}</td><td>${family.partial}</td><td>${family.missing}</td><td>${family.excluded}</td><td>${family.total}</td></tr>`).join('')}</tbody></table></section>
<section id="matrix"><h2>Complete reference capability matrix</h2>${Object.entries(inventory.statuses).map(([key,value])=>`<p><strong class="${key}">${labels[key]}:</strong> ${esc(value)}</p>`).join('')}
${inventory.families.map(family=>`<section class="family" id="family-${family.id}"><h3>${family.id}: ${esc(family.name)}</h3><p class="source-list">Independent-app code: ${family.code.map(esc).join(' / ')}</p><p class="evidence">UI evidence: ${screenLinks(family.screens)}</p><table><thead><tr><th>ID</th><th>Reference capability</th><th>Status</th><th>Implemented behavior / material difference</th></tr></thead><tbody>${family.items.map(item=>`<tr><td>${family.id}-${item[0]}</td><td>${esc(item[1])}</td><td class="status ${item[2]}">${labels[item[2]]}</td><td>${esc(item[3])}</td></tr>`).join('')}</tbody></table></section>`).join('')}</section>
<section id="additions"><h2>Independent additions and extensions</h2><p>These ${inventory.enhancements.length} capabilities do not inflate the ${total}-bundle reference denominator.</p><table><thead><tr><th>ID</th><th>Capability</th><th>UI evidence</th><th>Independent-app source</th></tr></thead><tbody>${inventory.enhancements.map(row=>`<tr><td>${row[0]}</td><td>${esc(row[1])}</td><td class="evidence">${screenLinks(row[2])}</td><td><code>${esc(row[3])}</code></td></tr>`).join('')}</tbody></table></section>
<section id="gallery"><h2>Complete screenshot gallery</h2><p>${captures.length} captured surfaces. All current destinations are included; related actions can share a surface. Full-size PNGs are supplied for details that are too small in PDF thumbnails.</p><div class="gallery">${captures.map(capture=>`<figure class="capture" id="${esc(capture.id)}"><a href="screenshots/${capture.file}"><img src="${image(capture)}" alt="${esc(capture.title)}"></a><figcaption><strong>${esc(capture.id)} / ${esc(capture.title)}</strong><small>Destination: ${esc(capture.page)} / Synthetic fixture, not a live tenant.</small></figcaption></figure>`).join('')}</div></section>
<footer>Open Field Engineer / Independently authored, provider-neutral software. Generated from the scoped inventory and reproducible synthetic evidence. Review current source and live integration requirements before operational use.</footer></main></body></html>`;
}
const csvField=value=>`"${String(value).replaceAll('"','""')}"`;
const csv=[['id','family','capability','status','implementation_and_gap','ui_evidence','source_evidence'],...rows.map(row=>[row.id,row.family,row.capability,labels[row.status],row.detail,row.screens.join('; '),row.code.join('; ')])].map(row=>row.map(csvField).join(',')).join('\n')+'\n';
await writeFile(resolve('docs/functionality-coverage.md'),reportMarkdown);
await writeFile(join(root,'summary.json'),JSON.stringify(summary,null,2)+'\n');
await writeFile(join(root,'coverage.csv'),csv);
await writeFile(join(root,'index.html'),html());
const browser=await chromium.launch({headless:true});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1100}});
  await page.setContent(html(true),{waitUntil:'load'});
  await page.evaluate(async()=>{
    await globalThis.document.fonts.ready;
    for(const image of globalThis.document.images){
      await image.decode();
      const ratio=Math.min(1,900/image.naturalWidth,900/image.naturalHeight);
      const canvas=globalThis.document.createElement('canvas');
      canvas.width=Math.round(image.naturalWidth*ratio);canvas.height=Math.round(image.naturalHeight*ratio);
      const context=canvas.getContext('2d');if(!context)throw new Error('PDF thumbnail canvas is unavailable.');
      context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
      image.src=canvas.toDataURL('image/jpeg',0.78);await image.decode();
    }
  });
  await page.pdf({path:join(output,'open-field-engineer-coverage.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true,displayHeaderFooter:true,headerTemplate:'<div style="font:8px sans-serif;width:100%;text-align:center;color:#536b7d">Open Field Engineer / Functionality coverage</div>',footerTemplate:'<div style="font:8px sans-serif;width:100%;text-align:center;color:#536b7d"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',margin:{top:'16mm',bottom:'16mm',left:'13mm',right:'13mm'}});
  await page.screenshot({path:join(output,'report-preview.png'),fullPage:false,animations:'disabled'});
  await mkdir(join(output,'contact-sheets'),{recursive:true});
  for(let offset=0;offset<captures.length;offset+=12){
    const subset=captures.slice(offset,offset+12);
    await page.setViewportSize({width:1800,height:1350});
    await page.setContent(`<html><head><style>body{margin:0;padding:24px;background:#edf2f5;color:#243746;font:14px system-ui}h1{font-size:23px;margin:0 0 15px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.card{background:white;border:1px solid #bacbd5;padding:9px}.card img{width:100%;height:240px;object-fit:contain;object-position:top;background:#f2f6f8}.card p{margin:7px 0 0;font-weight:600}</style></head><body><h1>UI evidence ${offset+1}-${offset+subset.length} / ${captures.length}</h1><div class="grid">${subset.map(capture=>`<div class="card"><img src="data:image/png;base64,${images.get(capture.file).toString('base64')}"><p>${esc(capture.id)}</p></div>`).join('')}</div></body></html>`,{waitUntil:'load'});
    await page.screenshot({path:join(output,'contact-sheets',`${String(Math.floor(offset/12)+1).padStart(2,'0')}.png`),fullPage:true});
  }
}finally{await browser.close();}
const pdf=await readFile(join(output,'open-field-engineer-coverage.pdf'));
const doc=await getDocumentProxy(new Uint8Array(pdf));
try{
const text=await extractText(doc,{mergePages:true});
for(const value of [inventory.title.split(' functionality')[0],'Not 1:1 parity',String(total),'EXC-06','Complete screenshot gallery'])if(!text.text.includes(value))throw new Error(`PDF text validation failed: ${value}`);
const compactText=text.text.replace(/\s+/g,'');
for(const id of [...rows.map(row=>row.id),...inventory.enhancements.map(row=>row[0]),...captures.map(capture=>capture.id)])if(!compactText.includes(id))throw new Error(`PDF omitted evidence or capability ID: ${id}`);
if(doc.numPages<10)throw new Error('PDF is unexpectedly short for the complete report.');
const archive={
  'index.html':strToU8(html()),
  'functionality-coverage.md':strToU8(markdown('screenshots/')),
  'coverage.csv':strToU8(csv),
  'summary.json':strToU8(JSON.stringify(summary,null,2)),
  'capability-inventory.json':strToU8(JSON.stringify(inventory,null,2)),
  'screenshots.json':strToU8(JSON.stringify(evidence,null,2)),
  'capture-context.json':strToU8(JSON.stringify(context,null,2)),
  'capture-validation.json':strToU8(JSON.stringify(validation,null,2)),
  'open-field-engineer-coverage.pdf':new Uint8Array(pdf),
};
for(const [file,image]of images)archive[`screenshots/${file}`]=[new Uint8Array(image),{level:0}];
const zip=zipSync(archive,{level:6});
const unpacked=unzipSync(zip);
if(JSON.stringify(Object.keys(unpacked).sort())!==JSON.stringify(Object.keys(archive).sort()))throw new Error('Archive file list differs from the evidence manifest.');
for(const [file,image]of images)if(!Buffer.from(unpacked[`screenshots/${file}`]).equals(image))throw new Error(`Archive changed a full-size screenshot: ${file}`);
await writeFile(join(output,'open-field-engineer-evidence.zip'),zip);
await writeFile(join(output,'artifact-validation.json'),JSON.stringify({...summary,pdfPages:doc.numPages,pdfBytes:pdf.length,archiveBytes:zip.length,pdfSha256:createHash('sha256').update(pdf).digest('hex'),archiveSha256:createHash('sha256').update(zip).digest('hex'),evidenceFiles:captures.length},null,2)+'\n');
console.log(JSON.stringify({...summary,pdfPages:doc.numPages,pdfMiB:Number((pdf.length/1024/1024).toFixed(2)),archiveMiB:Number((zip.length/1024/1024).toFixed(2)),output},null,2));
}finally{await doc.loadingTask.destroy();}
