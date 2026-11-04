import {describe,expect,it} from 'vitest';
import {readFile,stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {navigation} from '../../apps/web/src/navigation';

describe('capability coverage and synthetic UI evidence',()=>{
  it('reconciles reference bundles without counting partials or enhancements as full equivalents',async()=>{
    const inventory=JSON.parse(await readFile(resolve('docs/ui-evidence/capability-inventory.json'),'utf8'));
    const summary=JSON.parse(await readFile(resolve('docs/ui-evidence/summary.json'),'utf8'));
    const rows=inventory.families.flatMap((family:{id:string;items:string[][]})=>family.items.map(item=>({id:`${family.id}-${item[0]}`,status:item[2]})));
    const statuses=['full','partial','missing','excluded'];
    expect(new Set(rows.map((row:{id:string})=>row.id)).size).toBe(rows.length);
    expect(rows.every((row:{status:string})=>statuses.includes(row.status))).toBe(true);
    const counts=statuses.map(status=>rows.filter((row:{status:string})=>row.status===status).length);
    expect(counts.reduce((sum,value)=>sum+value,0)).toBe(rows.length);
    for(const status of statuses)expect(summary[status]).toBe(rows.filter((row:{status:string})=>row.status===status).length);
    expect(summary.referenceCapabilities).toBe(rows.length);
    expect(inventory.assignmentExcluded).toEqual(['UX-02']);
    expect(summary.inScope).toBe(rows.filter((row:{id:string;status:string})=>row.status!=='excluded'&&!inventory.assignmentExcluded.includes(row.id)).length);
    expect(inventory.baseline.inScopeGapIds).toHaveLength(118);expect(new Set(inventory.baseline.inScopeGapIds).size).toBe(118);
    expect(inventory.baseline.inScopeGapIds.every((id:string)=>rows.some((row:{id:string})=>row.id===id)&&!inventory.assignmentExcluded.includes(id))).toBe(true);
    expect(summary.resolvedGapBundles).toBe(rows.filter((row:{id:string;status:string})=>inventory.baseline.inScopeGapIds.includes(row.id)&&row.status==='full').length);
    expect(summary.resolvedGapBundles+summary.remainingGapBundles).toBe(118);
    expect(rows.filter((row:{id:string;status:string})=>row.id.startsWith('EXC-')&&row.status==='excluded')).toHaveLength(6);
    expect(summary.enhancements).toBe(inventory.enhancements.length);
    expect(inventory.enhancements.every((row:string[])=>typeof row[0]==='string'&&row[0].startsWith('E'))).toBe(true);
    expect(inventory.scope).toContain('capability bundles');
  });
  it('maps every claimed UI evidence ID to a real, sufficiently sized PNG from synthetic capture',async()=>{
    const inventory=JSON.parse(await readFile(resolve('docs/ui-evidence/capability-inventory.json'),'utf8'));
    const gallery=JSON.parse(await readFile(resolve('docs/ui-evidence/screenshots.json'),'utf8'));
    const validation=JSON.parse(await readFile(resolve('docs/ui-evidence/capture-validation.json'),'utf8'));
    expect(gallery.synthetic).toBe(true);expect(validation.liveExternalRequests).toBe(0);expect(validation.uncaughtPageErrors).toBe(0);
    const ids=new Set(gallery.captures.map((item:{id:string})=>item.id));
    const required=[...inventory.families.flatMap((family:{screens:string[]})=>family.screens),...inventory.enhancements.flatMap((row:[string,string,string[]])=>row[2])];
    expect(required.every(id=>ids.has(id))).toBe(true);
    expect(ids.size).toBe(gallery.captures.length);expect(validation.captures).toBe(gallery.captures.length);
    expect(validation.pages).toBe(navigation.length);
    for(const entry of navigation)expect(gallery.captures.some((capture:{page:string})=>capture.page===entry.id)).toBe(true);
    for(const capture of gallery.captures){
      expect(capture.file).toMatch(/^[A-Za-z0-9_-]+\.png$/);
      const buffer=await readFile(resolve('docs/ui-evidence/screenshots',capture.file));
      expect(buffer.toString('hex',0,8)).toBe('89504e470d0a1a0a');expect(buffer.readUInt32BE(16)).toBeGreaterThanOrEqual(250);expect(buffer.readUInt32BE(20)).toBeGreaterThanOrEqual(90);
    }
    for(const file of [...inventory.families.flatMap((family:{code:string[]})=>family.code),...inventory.enhancements.map((row:[string,string,string[],string])=>row[3])])expect((await stat(resolve(file))).isFile()).toBe(true);
  });
});
