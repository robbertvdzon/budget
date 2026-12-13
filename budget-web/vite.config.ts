import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Lokaal draait de backend op een eigen poort; in het cluster stuurt nginx /api door.
const backend = process.env.BUDGET_BACKEND ?? 'http://localhost:8792'

export default defineConfig({
  plugins: [react()],
  server: { port: Number(process.env.PORT ?? 8091), strictPort: true, proxy: { '/api': backend } },
  build: { target: 'es2022', sourcemap: false },
  test: { environment: 'node' },
})
