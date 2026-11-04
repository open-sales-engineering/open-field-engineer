import {readFile} from 'node:fs/promises';
import {unzipSync,strFromU8} from 'fflate';
import {test,expect} from './fixtures';

test('portable skills and private legacy review work without importing tool authority or Career data into Work',async({page,backend})=>{
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();await expect(page.getByRole('heading',{name:'Portable workflow skills',exact:true})).toBeVisible();
  const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'Export selected portable skill ZIP',exact:true}).click();const download=await downloading,path=await download.path();if(!path)throw new Error('Synthetic portable skill download unavailable.');
  const zip=unzipSync(await readFile(path));expect(strFromU8(zip['skills/ofe-discovery/SKILL.md']!)).toContain('name: ofe-discovery');expect(zip['LICENSE.txt']).toBeTruthy();
  await page.getByText('Import a reviewed portable workflow manifest',{exact:true}).click();
  await page.getByLabel('Plain JSON portability file',{exact:true}).setInputFiles({name:'synthetic-workflow.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'ofe-portable-workflows',schemaVersion:1,skills:[{name:'synthetic-portable-writing',description:'Synthetic own writing guidance.',instructions:'Use concise synthetic source-backed headings.'}]}))});
  await page.getByRole('checkbox',{name:/This is my own intentionally supplied profile/}).check();await page.getByRole('button',{name:'Upload only to private review quarantine',exact:true}).click();
  await page.getByText(/^Private import .+ \/ version 1/).click();await page.getByRole('combobox',{name:'Explicit target personal workflow',exact:true}).selectOption('research');
  await page.getByRole('button',{name:'Apply reviewed skill as personal preferences',exact:true}).click();await page.getByRole('combobox',{name:'Workflow instruction',exact:true}).selectOption('research');
  await expect(page.getByRole('textbox',{name:'Additional drafting instructions',exact:true})).toHaveValue('Use concise synthetic source-backed headings.');
  await page.getByRole('button',{name:'Memory',exact:true}).click();await page.getByText('Import my own neutral legacy profile/history JSON',{exact:true}).click();
  await page.getByLabel('Plain JSON portability file',{exact:true}).setInputFiles({name:'synthetic-legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'ofe-legacy-memory',schemaVersion:1,entries:[{content:'Synthetic portable private Career marker.',kind:'fact',purposeHint:'career'}]}))});
  await page.getByRole('checkbox',{name:/This is my own intentionally supplied profile/}).check();await page.getByRole('button',{name:'Upload only to private review quarantine',exact:true}).click();
  await page.getByText(/^Private import .+ \/ version 1/).click();await expect(page.getByRole('button',{name:'Review into explicit Work scope',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Review into private Career memory',exact:true}).click();await page.getByRole('combobox',{name:'Memory purpose',exact:true}).selectOption('career');
  const memory=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Private career',exact:true})});await expect(memory.getByText('Synthetic portable private Career marker.',{exact:true})).toBeVisible();
});
