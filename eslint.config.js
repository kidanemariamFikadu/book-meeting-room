// @ts-check
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

/**
 * Flat ESLint config. Prettier owns formatting, so no stylistic rules here:
 * this catches bugs, not taste. Type-aware rules are left off on purpose: they
 * need a TypeScript program per workspace and make `npm run lint` several
 * times slower, and `tsc` already runs with strict settings in CI.
 */
export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      'client/dist-types/**',
      '**/*.tsbuildinfo',
      'playwright-report/**',
      'test-results/**',
      'coverage/**',
      // Plain browser script served as-is, outside the TypeScript build.
      'client/public/**',
    ],
  },

  ...tseslint.configs.recommended,

  {
    rules: {
      // tsc enforces unused locals; keep the lint rule aligned with it, and
      // allow the `_name` convention for parameters that must be declared.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      'no-console': 'off',
    },
  },

  {
    // Rules of Hooks and exhaustive dependencies, for the React client only.
    // Only the two classic rules: the preset's React Compiler rules assume a
    // compiler this project does not use, and flag React Hook Form's watch().
    files: ['client/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },

  {
    // Tests and fixtures routinely assert on values they just built.
    files: ['**/tests/**', 'e2e/**'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
)
