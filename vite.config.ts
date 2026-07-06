import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5199 },
  preview: { port: 5199 },
  build: {
    chunkSizeWarningLimit: 1600, // phaser is one big chunk
    sourcemap: true,
  },
});
