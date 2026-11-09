import { defineConfig } from '@playwright/test';
import {loadEnvironment} from './scripts/environment';

Object.assign(process.env,await loadEnvironment('test'));

export default defineConfig({
  testDir: './tests',
  projects:[
    {name:'browser',testMatch:'browser/**/*.spec.ts',use:{browserName:'chromium',headless:true}},
    {name:'desktop',testMatch:'desktop/**/*.spec.ts'},
  ],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  workers: 2,
  fullyParallel: true,
  retries: 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { trace: 'retain-on-failure' },
});
