import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-vendor';
          if (/node_modules\/(chart\.js|react-chartjs-2)\//.test(id)) return 'charts';
          if (/node_modules\/(leaflet|react-leaflet)\//.test(id)) return 'maps';
          if (/node_modules\/(lucide-react|axios)\//.test(id)) return 'ui-vendor';
          return undefined;
        },
      },
    },
  },
});
