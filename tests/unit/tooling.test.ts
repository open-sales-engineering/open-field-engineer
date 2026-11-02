import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { glob } from 'glob';

const require = createRequire(import.meta.url);

describe('patched tooling compatibility', () => {
  it('uses the patched named matcher import in accessibility rules', () => {
    const { Linter } = require('eslint');
    const plugin = require('@htmlacademy/eslint-plugin-jsx-a11y');
    const linter = new Linter();
    const messages = linter.verify('const fixture = <label htmlFor="fixture">Fixture label<input id="fixture" /></label>;', [{
      files: ['**/*.jsx'],
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { 'jsx-a11y': plugin },
      rules: { 'jsx-a11y/label-has-associated-control': ['error', { labelComponents: ['*Label'], controlComponents: ['*Control'] }] },
    }], 'fixture.jsx');
    expect(messages).toEqual([]);
  });

  it('respects a pre-aborted signal rather than starting a filesystem traversal', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Synthetic cancellation'));
    await expect(glob('**/*', { cwd: process.cwd(), signal: controller.signal })).rejects.toThrow('Synthetic cancellation');
  });
});
