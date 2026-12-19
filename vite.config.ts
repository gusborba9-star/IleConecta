import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// Identificação desta publicação: o app compara com /version.json para avisar quem está com a versão antiga aberta.
const BUILD_ID = process.env.VERCEL_GIT_COMMIT_SHA ?? String(Date.now());
const versionFile = (): Plugin => ({
  name: "version-file",
  generateBundle() { this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: BUILD_ID }) }); },
});

export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Separa bibliotecas estáveis do código do app: a cada publicação só o código do app muda, e o navegador reaproveita do cache
        // react/react-router e o cliente Supabase (hoje ~60% do JavaScript de entrada). Não altera o que é carregado na primeira visita.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return "vendor-react";
          if (/node_modules\/(@supabase|iceberg-js)\//.test(id)) return "vendor-supabase";
          return undefined;
        },
      },
    },
  },
  server: {
    host: "::",
    port: 8080,
  },
});
