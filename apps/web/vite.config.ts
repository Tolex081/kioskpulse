import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // The kiosk backend; secrets and fnn RPC stay server-side.
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
});
