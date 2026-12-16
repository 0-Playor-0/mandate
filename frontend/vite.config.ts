import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In dev, Vite proxies /api to the FastAPI server; in prod FastAPI serves dist/.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
