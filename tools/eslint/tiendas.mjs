/**
 * Reglas comunes de las tiendas públicas (cada `apps/store-*` y `libs/storefront`).
 * El índice de contratos arrastra zod y todos los esquemas (unos 95 kB comprimidos por
 * página): los valores se importan de su archivo sin zod; los tipos, de donde se quiera.
 */
export const storeImports = {
  files: ['**/*.ts'],
  ignores: ['**/*.spec.ts'],
  rules: {
    '@typescript-eslint/no-restricted-imports': [
      'error',
      {
        paths: [
          {
            name: '@o-stores/contracts',
            allowTypeImports: true,
            message:
              'El índice arrastra zod a la tienda. Importa el valor de su archivo sin zod (p. ej. @o-stores/contracts/errors) o usa `import type`.',
          },
        ],
      },
    ],
  },
};
