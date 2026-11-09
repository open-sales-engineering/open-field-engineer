import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {nativeFixture,seedNativeConnections} from '../support/native';

test('native CRM identity/team previews remain separate from actual approved writes',async({page,backend})=>{
  const native=await nativeFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();const ids=await seedNativeConnections(owner,native);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Accounts',exact:true}).click();await page.locator('button.account-row').filter({hasText:'Synthetic native customer'}).click();await page.getByRole('button',{name:'More account actions',exact:true}).click();await page.getByRole('button',{name:'Enrich from CRM',exact:true}).click();
    await page.getByRole('combobox',{name:'Native CRM connection',exact:true}).selectOption(ids.salesforceId);
    async function untilReady(button:string){
      await expect.poll(async()=>{
        const approval=page.getByRole('dialog',{name:'Approve this external tool call?',exact:true});
        if(await approval.isVisible())await approval.getByRole('button',{name:'Approve this call',exact:true}).click();
        return page.getByRole('button',{name:button,exact:true}).isEnabled();
      },{timeout:20_000}).toBe(true);
    }
    await page.getByRole('button',{name:'Look up exact native account',exact:true}).click();await untilReady('Look up exact native account');
    await page.getByRole('button',{name:'Apply observed native identity',exact:true}).click();
    await expect.poll(async()=>(await(await owner.request('/api/v1/state')).json()).value.workspace.accounts[0].crm?.accountId).toBe(native.account);
    await page.getByRole('button',{name:'Inspect native self and team roles',exact:true}).click();await untilReady('Inspect native self and team roles');
    await expect(page.getByText(/Native credential owner: synthetic-native-owner@example.test/)).toBeVisible();
    await page.getByRole('combobox',{name:'Observed active native role',exact:true}).selectOption('Synthetic partner');
    await page.getByRole('button',{name:'Preview own account-team assignment',exact:true}).click();await untilReady('Preview own account-team assignment');
    expect(native.members).toHaveLength(0);
    await page.getByRole('button',{name:'Review exact native action',exact:true}).click();
    const confirmation=page.getByRole('dialog',{name:'Confirm this exact native action',exact:true});await expect(confirmation).toContainText(native.user);
    await confirmation.getByRole('button',{name:'Confirm exact native action once',exact:true}).click();
    await expect.poll(async()=>{
      const approval=page.getByRole('dialog',{name:'Approve this external tool call?',exact:true});
      if(await approval.isVisible())await approval.getByRole('button',{name:'Approve this call',exact:true}).click();
      return(await(await owner.request(`/api/v1/native-actions?accountId=${ids.accountId}`)).json()).value[0]?.status;
    },{timeout:20_000}).toBe('completed');
    expect(native.members).toMatchObject([{UserId:native.user,TeamMemberRole:'Synthetic partner',AccountId:native.account}]);
    expect(native.api.requests.filter(request=>request.method==='POST')).toHaveLength(1);
  }finally{await native.close();}
});
