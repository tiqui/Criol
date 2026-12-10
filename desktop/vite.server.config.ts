import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Servidor da versão web (Docker): docker/main.mjs com todas as dependências (music-metadata etc.)
// num arquivo só, para o contêiner rodar com Node puro, sem node_modules.
export default defineConfig({
    build: {
        emptyOutDir: true,
        minify: false,
        outDir: resolve('out/server'),
        rollupOptions: { output: { entryFileNames: 'server.mjs', format: 'es', inlineDynamicImports: true } },
        ssr: resolve('docker/main.mjs'),
        target: 'node22',
    },
    resolve: { alias: { '@shared': resolve('src/shared') } },
    ssr: { noExternal: true, target: 'node' },
});
