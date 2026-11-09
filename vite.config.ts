import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {loadEnvironment} from './scripts/environment.ts';

export default defineConfig(async({command})=>{
  const environment=command==='serve'?await loadEnvironment('development'):{OFE_PORT:'4311'};
  const port=Number(environment.OFE_PORT);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('The development backend port is invalid.');
  return{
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
    proxy: { '/api': { target: `http://127.0.0.1:${port}` } },
  },
};});
