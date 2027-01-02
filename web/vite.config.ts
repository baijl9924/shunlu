import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    assetsInlineLimit: 8192,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/, priority: 20 },
            { name: 'vendor-icons', test: /node_modules[\\/]lucide-react[\\/]/, priority: 15 },
            { name: 'vendor-capacitor', test: /node_modules[\\/]@capacitor[\\/](core|app)[\\/]/, priority: 12 },
            { name: 'vendor-capacitor-native', test: /node_modules[\\/](@capacitor[\\/](filesystem|share)|@capacitor-community[\\/]text-to-speech)[\\/]/, priority: 11 },
            { name: 'vendor-qrcode', test: /node_modules[\\/]qrcode[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
      '/uploads': 'http://localhost:8787',
    },
  },
});
