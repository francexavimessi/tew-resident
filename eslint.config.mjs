// @ts-check
import js from '@eslint/js';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const WEB_FILES = ['apps/web/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'];

// eslint-config-next is written for a single app at the repo root: scope its rules to apps/web
// and drop its ignore-only entries (the global ignores below cover them).
const nextForWeb = nextCoreWebVitals
  .filter((config) => !(config.ignores && Object.keys(config).length === 1))
  .map((config) => ({ ...config, files: WEB_FILES }));

export default defineConfig([
  globalIgnores([
    '**/dist/',
    '**/.next/',
    '**/out/',
    '**/coverage/',
    '**/next-env.d.ts',
    'docs/',
    // Playwright output (e2e)
    '**/test-results/',
    '**/playwright-report/',
  ]),

  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: { allowDefaultProject: ['vitest.config.ts'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // Asymmetric matchers such as expect.any() are typed `any`.
    files: ['**/*.test.{ts,tsx}'],
    rules: { '@typescript-eslint/no-unsafe-assignment': 'off' },
  },

  ...nextForWeb,
  {
    files: WEB_FILES,
    settings: { next: { rootDir: 'apps/web/' } },
  },
  {
    // Tests render plain <a> elements on purpose (stand-ins in jsdom); the rule is for app code.
    files: ['apps/web/**/*.test.{ts,tsx}'],
    rules: { '@next/next/no-html-link-for-pages': 'off' },
  },

  prettier,
]);
