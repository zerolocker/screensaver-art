import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // Auth-gated, transactional, or app-facing routes — crawlable noise.
      // /download/ redirects to the DMG; each crawl would count as a download.
      disallow: ['/account', '/auth/', '/api/', '/checkout/', '/updates/', '/download/'],
    },
    sitemap: 'https://living-art-screensaver.com/sitemap.xml',
  }
}
