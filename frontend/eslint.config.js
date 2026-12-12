// Verificação de segurança do JavaScript/TypeScript (npm run lint:security).
import security from "eslint-plugin-security";
import globals from "globals";
import tseslint from "typescript-eslint";

// O código tem comentários "eslint-disable react-hooks/..."; sem a regra declarada o ESLint dá erro.
// Aqui só a segurança é verificada, então a regra existe e não faz nada.
const reactHooksSemRegras = { rules: { "exhaustive-deps": { create: () => ({}) } } };

export default tseslint.config(
  // Gerados a partir de src/ ou compilados: analisar o original já basta.
  { ignores: ["dist/**", "node_modules/**", "public/js/cloud-burst.js", "public/js/bob-engine.js"] },
  { linterOptions: { reportUnusedDisableDirectives: "off" } },
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { security, "@typescript-eslint": tseslint.plugin, "react-hooks": reactHooksSemRegras },
    rules: {
      ...security.configs.recommended.rules,
      // Desligada: marca quase todo objeto[chave] (267 avisos aqui) e esconderia os alertas úteis.
      "security/detect-object-injection": "off",
      // Execução de texto como código: sempre erro.
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
    },
  },
);
