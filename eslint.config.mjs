import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores(["node_modules", "dist", "tools", "src/*.test.ts"]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ["eslint.config.mjs"] } },
    },
    rules: {
      // The review bot checks this too; the recommended set leaves it off.
      "obsidianmd/prefer-create-el": "warn",
    },
  },
]);
