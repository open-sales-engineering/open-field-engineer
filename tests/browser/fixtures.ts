import {test as base,expect} from '@playwright/test';
import {testServer} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {apiFixture} from '../support/api';

export {expect};
export const test=base.extend<{backend:Awaited<ReturnType<typeof testServer>>;remote:Awaited<ReturnType<typeof mcpFixture>>;api:Awaited<ReturnType<typeof apiFixture>>}>({
  backend:async({browserName},use)=>{
    if(browserName!=='chromium')throw new Error('These fixtures validate the Chromium web/desktop client.');
    const backend=await testServer();try{await use(backend);}finally{await backend.close();}
  },
  remote:async({browserName},use)=>{
    if(browserName!=='chromium')throw new Error('Synthetic MCP fixture requires Chromium tests.');
    const remote=await mcpFixture();try{await use(remote);}finally{await remote.close();}
  },
  api:async({browserName},use)=>{
    if(browserName!=='chromium')throw new Error('Synthetic API fixture requires Chromium tests.');
    const api=await apiFixture();try{await use(api);}finally{await api.close();}
  },
});
