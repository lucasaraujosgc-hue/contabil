import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    rollupOptions: {
      // ms-auth.html = página de retorno do login Microsoft (To Do)
      input: { main: 'index.html', msAuth: 'ms-auth.html' },
    },
  },
  server: {
    // `npm run dev` (Vite :5173) encaminha as chamadas de API para o Express (:3000).
    proxy: {
      '/api': { target: `http://localhost:${process.env.PORT || 3000}`, changeOrigin: true },
    },
  },
});
