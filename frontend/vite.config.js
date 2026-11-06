import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.API_PORT || 5002}`,
        changeOrigin: true,
      },
      '/socket.io': {
        target: `http://localhost:${process.env.API_PORT || 5002}`,
        ws: true,
      }
    }
  }
})
