import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FitGO — Tu mejor versión',
    short_name: 'FitGO',
    description: 'App de fitness gamificada. Entrena, registra tu nutrición y planifica tu progreso.',
    start_url: '/',
    display: 'standalone',
    background_color: '#0f0f0f',
    theme_color: '#6c5ce7',
    orientation: 'portrait',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-192.png', sizes: 'any', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
