import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
import {testServer,TestClient} from '../support/server';
import {testFrontend} from '../support/frontend';

async function invitationFixture(backend:Awaited<ReturnType<typeof testServer>>){
  const owner=new TestClient(backend.origin);await owner.login();
  const ownerSession=(await(await owner.request('/api/v1/auth/session')).json()).value;
  const first=(await(await owner.request('/api/v1/invitations','POST',{email:'existing-invitee@example.test',role:'member'})).json()).value;
  const peer=new TestClient(backend.origin);await peer.acceptInvitation(new URL(first.url).searchParams.get('invite')!,'Synthetic existing invitee');
  const peerSession=(await(await peer.request('/api/v1/auth/session')).json()).value;
  const target=randomUUID();
  await backend.application.database.pool.query("INSERT INTO workspaces(id,name) VALUES($1,'Synthetic invited workspace')",[target]);
  await backend.application.database.pool.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')",[target,ownerSession.user.id]);
  owner.workspaceId=target;
  const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'existing-invitee@example.test',role:'viewer'})).json()).value;
  return{owner,peer,peerId:peerSession.user.id,target,token:new URL(invitation.url).searchParams.get('invite')!};
}

test('an existing account signs in and explicitly accepts the invited workspace without URL token storage',async({page,backend})=>{
  const fixture=await invitationFixture(backend),frontend=await testFrontend(backend.origin);
  try{
    let joins=0;page.on('request',request=>{if(new URL(request.url()).pathname==='/api/v1/auth/invitations/join')joins++;});
    await page.goto(`${frontend.origin}/?invite=${fixture.token}&view=accounts#settings-personal`);
    const existing=page.getByRole('button',{name:'Sign in with an existing account',exact:true});
    await expect(existing).toBeVisible();await existing.click();
    await page.getByLabel('Email',{exact:true}).fill('existing-invitee@example.test');
    await page.getByLabel('Password',{exact:true}).fill('Synthetic-invited-password-42!');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    const heading=page.getByRole('heading',{name:'Accept workspace invitation',exact:true});
    await expect(heading).toBeVisible();await expect(heading).toBeFocused();
    await expect(page.getByText('existing-invitee@example.test',{exact:true})).toBeVisible();
    expect(joins).toBe(0);
    expect(new URL(page.url()).searchParams.has('invite')).toBe(false);
    expect(new URL(page.url()).searchParams.get('view')).toBe('accounts');
    expect(new URL(page.url()).hash).toBe('#settings-personal');
    await page.goto(`${frontend.origin}/?invite=${fixture.token}&view=accounts#settings-personal`);
    await expect(heading).toBeVisible();
    await page.getByRole('button',{name:'Accept invitation',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(fixture.target);
    expect(joins).toBe(1);
    const stored=await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}));
    expect(stored).not.toContain(fixture.token);
    const membership=(await(await fixture.peer.request('/api/v1/auth/session')).json()).value.workspaces.find((row:{id:string})=>row.id===fixture.target);
    expect(membership.role).toBe('viewer');
    await page.evaluate(id=>localStorage.setItem('ofe.workspaceId',id),fixture.peer.workspaceId);
    await page.goto(`${frontend.origin}/?workspace=${fixture.target}`);
    await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(fixture.target);
    expect(new URL(page.url()).searchParams.has('workspace')).toBe(false);
    await page.reload();await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(fixture.target);
  }finally{try{await page.close();}finally{await frontend.close();}}
});

test('a wrong signed-in account can switch accounts, accept once and recover from a reused link',async({page,backend})=>{
  const fixture=await invitationFixture(backend),frontend=await testFrontend(backend.origin);
  try{
    await page.goto(frontend.origin);
    await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
    const previous=await page.getByRole('combobox',{name:'Workspace',exact:true}).inputValue();
    const link=`${frontend.origin}/?invite=${fixture.token}`;
    await page.goto(link);await page.getByRole('button',{name:'Accept invitation',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('invalid for this account');
    await page.getByRole('button',{name:'Cancel invitation',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(previous);
    await page.goto(link);
    await page.getByRole('button',{name:'Use a different account',exact:true}).click();
    await page.getByLabel('Email',{exact:true}).fill('existing-invitee@example.test');await page.getByLabel('Password',{exact:true}).fill('Synthetic-invited-password-42!');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Accept invitation',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(fixture.target);
    await page.goto(link);await page.getByRole('button',{name:'Accept invitation',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('expired');
    await page.getByRole('button',{name:'Cancel invitation',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(fixture.target);
  }finally{try{await page.close();}finally{await frontend.close();}}
});

test('an existing account without memberships completes its required password change before joining',async({page,backend})=>{
  const fixture=await invitationFixture(backend),frontend=await testFrontend(backend.origin);
  try{
    await backend.application.database.pool.query('DELETE FROM memberships WHERE user_id=$1',[fixture.peerId]);
    await backend.application.database.pool.query('UPDATE users SET password_change_required=true WHERE id=$1',[fixture.peerId]);
    await page.goto(`${frontend.origin}/?invite=${fixture.token}`);
    await page.getByRole('button',{name:'Sign in with an existing account',exact:true}).click();
    await page.getByLabel('Email',{exact:true}).fill('existing-invitee@example.test');await page.getByLabel('Password',{exact:true}).fill('Synthetic-invited-password-42!');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Change your initial password',exact:true})).toBeVisible();
    await page.getByLabel('Current password',{exact:true}).fill('Synthetic-invited-password-42!');
    await page.getByLabel('New password',{exact:true}).fill('Synthetic-joined-password-73!');
    await page.getByLabel('Confirm new password',{exact:true}).fill('Synthetic-joined-password-73!');
    await page.getByRole('button',{name:'Change password and continue',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Accept workspace invitation',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Accept invitation',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(fixture.target);
  }finally{try{await page.close();}finally{await frontend.close();}}
});

test('invitation-only account creation still opens the invited workspace',async({page,backend})=>{
  const fixture=await invitationFixture(backend),frontend=await testFrontend(backend.origin);
  try{
    const invitation=(await(await fixture.owner.request('/api/v1/invitations','POST',{email:'new-invitee@example.test',role:'member'})).json()).value;
    await page.goto(`${frontend.origin}/?invite=${new URL(invitation.url).searchParams.get('invite')}`);
    await page.getByLabel('Your display name',{exact:true}).fill('Synthetic new invitee');
    await page.getByLabel('Password',{exact:true}).fill('Synthetic-new-invite-password-42!');
    await page.getByRole('button',{name:'Create invited account',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Workspace',exact:true})).toHaveValue(fixture.target);
    await expect(page.getByRole('heading',{name:'Accept workspace invitation',exact:true})).toHaveCount(0);
  }finally{try{await page.close();}finally{await frontend.close();}}
});
