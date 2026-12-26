import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['.next/**', '.internal/**', 'node_modules/**', 'evidence/**', 'public/demo-source/**', 'next-env.d.ts'] },
  ...tseslint.configs.recommended.map(config => ({ ...config, files: ['**/*.{ts,tsx}'] })),
  { files: ['**/*.{ts,tsx}'], rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }], '@typescript-eslint/no-explicit-any': 'error' } },
);
