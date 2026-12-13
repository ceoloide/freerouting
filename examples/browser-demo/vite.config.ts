import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { demoBackend } from './server/plugin.ts';

export default defineConfig({
  plugins: [react(), demoBackend()],
  // Local only: the backend reads files from the corney-island checkout.
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
});
