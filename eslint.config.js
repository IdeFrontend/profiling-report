import eslint from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import pluginVue from 'eslint-plugin-vue';
import vueParser from 'vue-eslint-parser';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'playground/dist/**',
      'playground/public/sudu/**',
      'playground/public/sudu/worker.js',
      'node_modules/**',
      '.vercel/**',
      '.remember/**',
      '.claude/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      // vendored runtime files (gitignored, fetched locally, never linted)
      'docs/ui/source/**/tailwind-play.js',
      'playground/public/sudu/**',
      'playground/public/sqljs/**',
      // DSH plugin build output: bundled viewer/CLI/wasm/worker (lib/ is gitignored)
      'integrations/dsh-profiling-report/lib/**',
      'integrations/dsh-profiling-report/vendor/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
  },

  {
    files: ['**/*.{ts,vue}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue'],
      },
    },
    rules: {
      'vue/multi-word-component-names': 'off',
      // vue-tsc treats `aria-label` as a native attribute and won't map it onto a
      // component's `ariaLabel` prop, so that prop keeps its camelCase binding.
      'vue/attribute-hyphenation': ['warn', 'always', { ignore: ['ariaLabel'] }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
);
