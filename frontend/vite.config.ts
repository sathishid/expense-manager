import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const certificateFile = process.env.HTTPS_CERT_FILE;
const privateKeyFile = process.env.HTTPS_KEY_FILE;

if (Boolean(certificateFile) !== Boolean(privateKeyFile)) {
  throw new Error("Set both HTTPS_CERT_FILE and HTTPS_KEY_FILE to enable local HTTPS.");
}

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        changeOrigin: true,
      },
    },
    ...(certificateFile && privateKeyFile
      ? {
          https: {
            cert: readFileSync(certificateFile),
            key: readFileSync(privateKeyFile),
          },
        }
      : {}),
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test-setup.ts",
  },
});
