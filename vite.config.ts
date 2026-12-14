import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The Secure Studio API runs as a separate Node process (`npm run
    // server`, loopback port 4321).  Proxying keeps the browser on a single
    // origin so the session cookie stays `SameSite=Strict` and no CORS is
    // needed in development.
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4321",
        changeOrigin: false,
      },
    },
  },
})
