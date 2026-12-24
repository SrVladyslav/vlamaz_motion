import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    fs: { allow: [path.resolve(__dirname, "..")] },
  },
  build: { target: "es2022", sourcemap: false },
  test: { environment: "jsdom", include: ["test/**/*.test.ts"] },
});
