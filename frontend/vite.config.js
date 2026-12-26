import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: Number(process.env.STUDIO_UI_PORT || 5173),
    strictPort: true,
    proxy: { '/api': process.env.STUDIO_API_URL || 'http://127.0.0.1:8000' },
  },
  preview: {
    proxy: { '/api': process.env.STUDIO_API_URL || 'http://127.0.0.1:8000' },
  },
});
