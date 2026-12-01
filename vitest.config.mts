import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  oxc: { jsx: { runtime: "automatic" } }, // los .tsx de prueba (PDF) usan JSX
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "node" },
});
