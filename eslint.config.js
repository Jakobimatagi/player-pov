import eslint from '@eslint/js'
import prettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    // .claude/ holds local agent worktrees (whole repo copies) that would otherwise be linted too.
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'public/**',
      '.claude/**',
      'supabase/functions/mcp/connector.js',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      // R3F hands back live Three.js objects (renderer, camera, meshes) that
      // the frame loop is supposed to mutate.
      'react-hooks/immutability': 'off',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='useFrame'] NewExpression",
          message: 'useFrame must not allocate. Move `new` outside the callback.',
        },
      ],
    },
  },
  {
    // shadcn/ui files export their cva variants next to the components.
    files: ['src/components/ui/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  prettier,
)
