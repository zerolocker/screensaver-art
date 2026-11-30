import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/account', '/auth/', '/api/', '/checkout/', '/updates/', '/download/'],
    },
    sitemap: 'https://living-art-screensaver.com/sitemap.xml',
  }
}
