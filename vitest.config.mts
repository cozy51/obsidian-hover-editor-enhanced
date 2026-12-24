import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { obsidian: fileURLToPath(new URL("tests/unit/obsidian.stub.ts", import.meta.url)) } },
  test: { include: ["tests/unit/**/*.test.ts"] },
});
