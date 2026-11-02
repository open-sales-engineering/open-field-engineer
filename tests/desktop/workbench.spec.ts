import { test, expect, addAccount, addProvider, fixtureServers } from './fixtures';

test('records, edits and deletes a persistent account workspace with keyboard-accessible forms', async ({ desktop }) => {
  let page = desktop.page;
  await addAccount(page);
  await page.getByRole('button', { name: 'Pipeline', exact: true }).click();
  await page.getByRole('button', { name: 'Add opportunity' }).first().click();
  let dialog = page.getByRole('dialog', { name: 'Add opportunity' });
  await dialog.getByLabel('Opportunity name').fill('Synthetic technical evaluation');
  await dialog.getByRole('combobox', { name: 'Stage', exact: true }).selectOption('evaluation');
  await dialog.getByLabel('Amount', { exact: true }).fill('42000');
  await dialog.getByLabel('Next decision or action').fill('Validate synthetic success criteria.');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic technical evaluation' })).toBeVisible();
  await page.getByRole('button', { name: 'Engagements', exact: true }).click();
  await page.getByRole('button', { name: 'Add engagement', exact: true }).first().click();
  dialog = page.getByRole('dialog', { name: 'Add engagement notes' });
  await dialog.getByLabel('Engagement title').fill('Synthetic discovery session');
  await dialog.getByLabel('Notes', { exact: true }).fill('Synthetic criteria were recorded. No real customer data is present.');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Next steps', exact: true }).click();
  await page.getByRole('button', { name: 'Add next step', exact: true }).first().click();
  dialog = page.getByRole('dialog', { name: 'Add next step' });
  await dialog.getByLabel('Next step', { exact: true }).fill('Review synthetic criteria');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Complete Review synthetic criteria' }).click();
  await page.getByRole('checkbox', { name: 'Include completed steps' }).check();
  await expect(page.getByRole('button', { name: 'Reopen Review synthetic criteria' })).toBeVisible();
  page = await desktop.restart();
  const loaded = await page.evaluate(() => window.fieldEngineer!.load());
  expect(loaded.ok).toBe(true);
  if (!loaded.ok) throw new Error(loaded.error.message);
  expect(loaded.value.workspace.accounts).toHaveLength(1);
  expect(loaded.value.workspace.opportunities).toHaveLength(1);
  expect(loaded.value.workspace.engagements).toHaveLength(1);
  expect(loaded.value.workspace.tasks[0]?.status).toBe('done');
  await page.getByRole('button', { name: 'Accounts', exact: true }).click();
  await page.getByRole('button', { name: /^Synthetic Workshop/ }).click();
  await page.getByRole('button', { name: 'Edit Synthetic Workshop' }).click();
  dialog = page.getByRole('dialog', { name: 'Edit account' });
  await dialog.getByLabel('Account name').fill('Synthetic Workshop renamed');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Synthetic Workshop' })).toBeFocused();
  await page.getByRole('button', { name: 'Delete Synthetic Workshop' }).click();
  await page.getByRole('button', { name: 'Delete permanently' }).click();
  const deleted = await page.evaluate(() => window.fieldEngineer!.load());
  if (!deleted.ok) throw new Error(deleted.error.message);
  expect(deleted.value.workspace.accounts).toEqual([]);
  expect(deleted.value.workspace.opportunities).toEqual([]);
  expect(deleted.value.workspace.engagements).toEqual([]);
  expect(deleted.value.workspace.tasks).toEqual([]);
});

test('uses a local-key provider protocol without exposing the key or another account', async ({ desktop }, testInfo) => {
  const server = await fixtureServers();
  try {
    const page = desktop.page;
    await addAccount(page, 'Synthetic selected account', 'Selected synthetic evaluation criteria.');
    await addAccount(page, 'Synthetic other account', 'SYNTHETIC_OTHER_PRIVATE');
    await page.getByLabel('Working account').selectOption({ label: 'Synthetic selected account' });
    await addProvider(page, server.url);
    await page.getByRole('button', { name: 'Test and list models' }).click();
    await expect(page.getByRole('dialog', { name: 'Available models: Synthetic provider' })).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await page.getByRole('button', { name: 'Field assistant', exact: true }).click();
    await page.getByRole('combobox', { name: 'Playbook', exact: true }).selectOption('evaluation');
    await page.getByLabel('Assistant request').fill('Draft a synthetic evaluation plan from the recorded evidence.');
    await page.getByRole('button', { name: 'Run assistant' }).click();
    await expect(page.getByText('Playbook draft saved. Review it in Drafts before sending.')).toBeVisible();
    expect(server.providerRequests[0]?.authorization).toBe('Bearer synthetic-provider-key');
    expect(JSON.stringify(server.providerRequests.map((request) => request.body))).not.toContain('SYNTHETIC_OTHER_PRIVATE');
    const loaded = await page.evaluate(() => window.fieldEngineer!.load());
    if (!loaded.ok) throw new Error(loaded.error.message);
    expect(JSON.stringify(loaded.value)).not.toContain('synthetic-provider-key');
    expect(loaded.value.providers[0]?.hasKey).toBe(true);
    expect(loaded.value.workspace.artifacts).toHaveLength(1);
    expect(loaded.value.workspace.threads[0]?.messages).toHaveLength(2);
    await page.getByRole('button', { name: 'Drafts', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Synthetic evaluation plan' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('field-workbench.png'), fullPage: true });
  } finally {
    await server.close();
  }
});

test('requires exact MCP tool approval and stops a denied call without saving a new draft', async ({ desktop }) => {
  const server = await fixtureServers();
  try {
    const page = desktop.page;
    await addAccount(page);
    await addProvider(page, server.url);
    await page.getByRole('button', { name: 'Add connector' }).click();
    let dialog = page.getByRole('dialog', { name: 'Add connector', exact: true });
    await dialog.getByLabel('Display name').fill('Synthetic evidence');
    await dialog.getByLabel('MCP endpoint URL').fill(`${server.url}/mcp`);
    await dialog.getByRole('button', { name: 'Save connector' }).click();
    await page.getByRole('button', { name: 'Discover and allow tools' }).click();
    dialog = page.getByRole('dialog', { name: 'Allowed tools: Synthetic evidence' });
    await dialog.getByRole('checkbox', { name: /fixture_read/ }).check();
    await dialog.getByRole('button', { name: 'Save allowed tools' }).click();
    await page.getByRole('checkbox', { name: 'Enable for assistant selection' }).check();
    await page.getByRole('button', { name: 'Field assistant', exact: true }).click();
    await page.getByRole('combobox', { name: 'Playbook', exact: true }).selectOption('evaluation');
    await page.getByRole('checkbox', { name: 'Synthetic evidence', exact: true }).check();
    await page.getByLabel('Assistant request').fill('Use synthetic external evidence.');
    await page.getByRole('button', { name: 'Run assistant' }).click();
    dialog = page.getByRole('dialog', { name: 'Approve this external tool call?' });
    await expect(dialog.getByText('fixture_read', { exact: true })).toBeVisible();
    expect(server.externalCalls).toBe(0);
    await dialog.getByRole('button', { name: 'Approve this call' }).click();
    await expect(page.getByText('Playbook draft saved. Review it in Drafts before sending.')).toBeVisible();
    expect(server.externalCalls).toBe(1);
    expect(JSON.stringify(server.providerRequests.at(-1)?.body)).toContain('Synthetic MCP evidence');
    await page.getByLabel('Assistant request').fill('Read synthetic external evidence again.');
    await page.getByRole('button', { name: 'Run assistant' }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Deny and stop' }).click();
    await expect(page.getByText(/OFE_TOOL_DENIED/)).toBeVisible();
    expect(server.externalCalls).toBe(1);
    const loaded = await page.evaluate(() => window.fieldEngineer!.load());
    if (!loaded.ok) throw new Error(loaded.error.message);
    expect(loaded.value.workspace.artifacts).toHaveLength(1);
    expect(loaded.value.workspace.threads[0]?.messages).toHaveLength(3);
  } finally {
    await server.close();
  }
});

test('cancels an in-flight provider request and permits a clean subsequent run', async ({ desktop }) => {
  const server = await fixtureServers();
  try {
    const page = desktop.page;
    await addAccount(page);
    await addProvider(page, server.url);
    server.setDelay(10_000);
    await page.getByRole('button', { name: 'Field assistant', exact: true }).click();
    await page.getByRole('combobox', { name: 'Playbook', exact: true }).selectOption('evaluation');
    await page.getByLabel('Assistant request').fill('Synthetic slow request.');
    await page.getByRole('button', { name: 'Run assistant' }).click();
    await expect.poll(() => server.providerRequests.length).toBe(1);
    await page.getByRole('button', { name: 'Cancel run' }).click();
    await expect(page.getByText(/OFE_CANCELLED/)).toBeVisible();
    const loaded = await page.evaluate(() => window.fieldEngineer!.load());
    if (!loaded.ok) throw new Error(loaded.error.message);
    expect(loaded.value.workspace.artifacts).toEqual([]);
    expect(loaded.value.workspace.threads[0]?.messages).toHaveLength(1);
    server.setDelay(0);
    await page.getByLabel('Assistant request').fill('Synthetic next request.');
    await page.getByRole('button', { name: 'Run assistant' }).click();
    await expect(page.getByText('Playbook draft saved. Review it in Drafts before sending.')).toBeVisible();
  } finally {
    await server.close();
  }
});
