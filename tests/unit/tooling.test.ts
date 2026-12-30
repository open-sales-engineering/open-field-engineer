import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

describe('accessibility lint rules', () => {
  it('match custom label and control components by pattern', () => {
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
});
