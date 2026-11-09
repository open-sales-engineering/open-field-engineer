import {describe,expect,it} from 'vitest';
import {readdir,readFile} from 'node:fs/promises';
import {z} from 'zod';
import {viewKeys} from '@ofe/contracts/domain';
import {runRequestSchema} from '@ofe/contracts';
import * as demo from '../../apps/server/src/demo-data';
import {demoWorkflowSamples} from '../../apps/server/src/demo-data-workflows';

describe('mandatory demo feature coverage',()=>{
  it('accounts for every app destination, workflow and migrated table',async()=>{
    const views=z.record(z.enum(viewKeys),z.array(z.enum(demo.demoSeededTables)).min(1)).safeParse(demo.demoViewTables);
    expect(views.success,'Every app destination needs declared demo fixtures.').toBe(true);
    const exceptions=z.record(z.string(),z.string().min(20)).parse(demo.demoTableExceptions);
    const directory=new URL('../../apps/server/migrations/',import.meta.url);
    const files=(await readdir(directory)).filter(file=>file.endsWith('.sql')&&!file.endsWith('.down.sql'));
    const tables=new Set<string>();
    for(const file of files){
      const sql=await readFile(new URL(file,directory),'utf8');
      for(const match of sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gi))tables.add(match[1]!.toLowerCase());
    }
    expect([...new Set([...demo.demoSeededTables,...Object.keys(exceptions)])].sort()).toEqual([...tables].sort());
    expect(Object.keys(demoWorkflowSamples).sort()).toEqual([...runRequestSchema.shape.workflow.unwrap().options].sort());
  });
});
