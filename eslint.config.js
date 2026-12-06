import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const BUSINESS_CODE = [
  'src/domain/**',
  'src/routes/**',
  'src/jobs/**',
  'src/views/**',
  'src/db/**',
  'src/app.tsx',
  'src/audit.ts',
  'src/auth.ts',
];

export default tseslint.config(
  { ignores: ['node_modules', 'public', 'drizzle', '.wrangler', '.agents', '.taste-skill', 'worker-configuration.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: BUSINESS_CODE,
    rules: {
      // Portability (PLAN.md §5): business code talks to ports only.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['cloudflare:*', '@cloudflare/*'], message: 'Business code must not depend on Cloudflare; use src/ports.' },
            { group: ['**/adapters/*', '**/platform/*'], message: 'Adapters are wired in src/platform only.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.name='raw']", message: 'raw() bypasses HTML escaping.' },
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML bypasses HTML escaping.',
        },
      ],
    },
  },
);
