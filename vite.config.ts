import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: 'apps/web',
  base: './',
  build: {
    outDir: 'dist', emptyOutDir: true,
    rolldownOptions: { output: { codeSplitting: { groups: [
      {name:'contracts',test:/[\\/]packages[\\/]contracts[\\/]|[\\/]node_modules[\\/]zod[\\/]/,includeDependenciesRecursively:false},
    ] } } },
  },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:4310' } },
  },
});
