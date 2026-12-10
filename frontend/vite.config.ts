import react from '@vitejs/plugin-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LandingPage } from './src/pages/LandingPage.tsx'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'prerender-public-home',
      transformIndexHtml(html) {
        return html.replace('<!-- public-home -->', () => renderToStaticMarkup(createElement(LandingPage)))
      },
    },
  ],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})
