import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
export default defineConfig({
  plugins: [react()],
  server: {
    fs: { allow: [resolve('.'), resolve('../node_modules'), resolve('../shared/src')] },
    proxy: {
      '/ws': { target: 'http://127.0.0.1:3000', ws: true },
      '/api': { target: 'http://127.0.0.1:3000', ws: true },
    },
  },
})
