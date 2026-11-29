import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'dist-artifact', 'node_modules', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { window: 'readonly', document: 'readonly', process: 'readonly', console: 'readonly' } },
    rules: {
      // Security guard-rails: any raw-HTML sink must be a deliberate, reviewed exception.
      'no-restricted-properties': ['error',
        { property: 'innerHTML', message: 'Use h()/textContent. User text must never be parsed as HTML.' },
        { property: 'outerHTML', message: 'Use h()/textContent.' },
        { property: 'insertAdjacentHTML', message: 'Use h()/textContent.' },
      ],
      'no-restricted-globals': ['error', { name: 'eval', message: 'No eval.' }],
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  { files: ['scripts/**', '*.config.*'], languageOptions: { globals: { process: 'readonly', console: 'readonly' } } },
);
