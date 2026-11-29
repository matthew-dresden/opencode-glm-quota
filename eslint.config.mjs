import js from "@eslint/js"
import pluginTs from "@typescript-eslint/eslint-plugin"
import globals from "globals"

/**
 * The flat config of record (eslint 10 removed the legacy .eslintrc
 * format). The rule set mirrors the legacy .eslintrc.json exactly: the
 * recommended bases plus the four house rules.
 */
export default [
  js.configs.recommended,
  {
    files: ["src/**/*.ts"],
    plugins: { "@typescript-eslint": pluginTs },
    languageOptions: {
      parser: (await import("@typescript-eslint/parser")).default,
      parserOptions: { ecmaVersion: 2022, sourceType: "module" },
      globals: { ...globals.node },
    },
    rules: {
      // TS files: the compiler and the TS-aware rules own these classes
      "no-undef": "off",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": ["error", { args: "after-used" }],
      "@typescript-eslint/explicit-function-return-type": "warn",
      "@typescript-eslint/no-explicit-any": "warn",
      "no-console": "off",
    },
  },
]
