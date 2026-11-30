import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// `after()` throws outside a request; stub only that.
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {},
}))

vi.mock('@/lib/github-release', () => ({
  getLatestRelease: vi.fn(),
  mintSignedAssetUrl: vi.fn(),
}))

const captureMock = vi.fn()
vi.mock('@/lib/posthog-server', () => ({
  getPostHogClient: () => ({ capture: captureMock }),
  flushPostHog: vi.fn(),
}))

import { GET } from '../[os]/route'
import { getLatestRelease, mintSignedAssetUrl } from '@/lib/github-release'

const TOKEN = 'phc_test'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15'

function call(headers: Record<string, string> = {}) {
  const request = new NextRequest('https://living-art-screensaver.com/download/mac', { headers })
  return GET(request, { params: Promise.resolve({ os: 'mac' }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.GITHUB_RELEASE_TOKEN = 'test-token'
  process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = TOKEN
  vi.mocked(getLatestRelease).mockResolvedValue({
    assets: [{ name: 'Living-Art-Screensaver-1.4.10-universal.dmg', url: 'https://api.github.com/.../dmg' }],
  } as never)
  vi.mocked(mintSignedAssetUrl).mockResolvedValue('https://objects.githubusercontent.com/signed-dmg')
})

afterEach(() => {
  delete process.env.GITHUB_RELEASE_TOKEN
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
})

describe('GET /download/[os] analytics', () => {
  it("reuses the visitor's PostHog id and records the user agent", async () => {
    const cookie = `ph_${TOKEN}_posthog=${encodeURIComponent(JSON.stringify({ distinct_id: 'visitor-123' }))}`

    const res = await call({ cookie, 'user-agent': SAFARI })

    expect(res.status).toBe(302)
    expect(captureMock).toHaveBeenCalledWith({
      distinctId: 'visitor-123',
      event: 'download_served',
      properties: {
        platform: 'macOS',
        asset: 'Living-Art-Screensaver-1.4.10-universal.dmg',
        has_posthog_cookie: true,
        $raw_user_agent: SAFARI,
      },
    })
  })

  it('marks a visitor without a cookie, such as a crawler', async () => {
    await call({ 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' })

    const { distinctId, properties } = captureMock.mock.calls[0][0]
    expect(distinctId).toMatch(/^anon-download-/)
    expect(properties.has_posthog_cookie).toBe(false)
    expect(properties.$raw_user_agent).toBe('Googlebot/2.1 (+http://www.google.com/bot.html)')
  })

  it('treats a malformed cookie as no cookie', async () => {
    await call({ cookie: `ph_${TOKEN}_posthog=not-json` })

    const { distinctId, properties } = captureMock.mock.calls[0][0]
    expect(distinctId).toMatch(/^anon-download-/)
    expect(properties.has_posthog_cookie).toBe(false)
    expect(properties.$raw_user_agent).toBeNull()
  })
})
