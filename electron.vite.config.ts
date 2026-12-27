import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import ahorro from './scripts/postcss-ahorro.mjs'

const shared = resolve(__dirname, 'src/shared')

export default defineConfig({
  main: {
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts'), 'mcp-tareas': resolve(__dirname, 'src/main/mcp-tareas.ts') } } },
    resolve: { alias: { '@shared': shared } }
  },
  preload: {
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts'), 'control-pc': resolve(__dirname, 'src/preload/control-pc.ts') } } },
    resolve: { alias: { '@shared': shared } }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } } },
    resolve: { alias: { '@shared': shared } },
    // Genera las reglas `:root.ahorro` del modo ahorro a partir de las animaciones infinitas (ver el plugin).
    css: { postcss: { plugins: [ahorro()] } },
    plugins: [react()]
  }
})
