import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type CreateAppOptions } from './app';

interface StartedTestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestApp(options: CreateAppOptions = {}): Promise<StartedTestServer> {
  const app = createApp(options);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral test port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Phase 7 Hardening, Security, PWA & A11y Verification', () => {
  const activeServers: StartedTestServer[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const s = activeServers.pop()!;
      await s.close();
    }
  });

  it('1. Enforces strict production CSP without unsafe-inline scripts and keeps iframe preview compatibility', async () => {
    const srv = await startTestApp({ nodeEnv: 'production' });
    activeServers.push(srv);

    const res = await fetch(`${srv.baseUrl}/api/health`);
    expect(res.status).toBe(200);

    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("frame-ancestors 'self' https://aistudio.google.com");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("manifest-src 'self'");
    expect(csp).toContain('https://fonts.gstatic.com');

    const scriptSrcMatch = csp.match(/script-src ([^;]+)/);
    expect(scriptSrcMatch?.[1]).toBeDefined();
    expect(scriptSrcMatch?.[1]).not.toContain("'unsafe-inline'");
    expect(scriptSrcMatch?.[1]).not.toContain("'unsafe-eval'");

    // Iframe embedding requires omitting X-Frame-Options
    expect(res.headers.get('x-frame-options')).toBeNull();
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups');
  });

  it('2. Enforces general and endpoint-specific rate limits returning HTTP 429 and RateLimit headers', async () => {
    const srv = await startTestApp({
      rateLimits: {
        apiMax: 50,
        examMax: 2,
      },
    });
    activeServers.push(srv);

    const r1 = await fetch(`${srv.baseUrl}/api/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assessmentId: 'asm_test' }),
    });
    expect(r1.status).toBe(401);
    expect(r1.headers.get('ratelimit-limit')).toBe('2');
    expect(r1.headers.get('ratelimit-remaining')).toBe('1');

    const r2 = await fetch(`${srv.baseUrl}/api/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assessmentId: 'asm_test' }),
    });
    expect(r2.status).toBe(401);
    expect(r2.headers.get('ratelimit-remaining')).toBe('0');

    const r3 = await fetch(`${srv.baseUrl}/api/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assessmentId: 'asm_test' }),
    });
    expect(r3.status).toBe(429);
    const body = (await r3.json()) as { error?: string };
    expect(body.error).toContain('rate limit');
  });

  it('3. Enforces Firebase App Check tokens when APP_CHECK_ENFORCE is active', async () => {
    const srv = await startTestApp({
      enforceAppCheck: true,
      appCheckVerifier: async (token: string) => {
        if (token !== 'valid-appcheck-jwt') {
          throw new Error('Bad App Check token');
        }
        return { appId: 'loom-app' };
      },
    });
    activeServers.push(srv);

    // Health and public config remain accessible
    const health = await fetch(`${srv.baseUrl}/api/health`);
    expect(health.status).toBe(200);
    const pubConfig = (await (await fetch(`${srv.baseUrl}/api/public/config`)).json()) as {
      appCheckEnforced: boolean;
    };
    expect(pubConfig.appCheckEnforced).toBe(true);

    // Protected route without App Check header -> 401 App Check required
    const missingRes = await fetch(`${srv.baseUrl}/api/auth/me`);
    expect(missingRes.status).toBe(401);
    expect((await missingRes.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining('App Check'),
    });

    // Invalid App Check header -> 401 Invalid token
    const badRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { 'X-Firebase-AppCheck': 'tampered-token' },
    });
    expect(badRes.status).toBe(401);
    expect((await badRes.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining('App Check'),
    });

    // Valid App Check header passes App Check and reaches Bearer auth layer
    const okAppCheckRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { 'X-Firebase-AppCheck': 'valid-appcheck-jwt' },
    });
    expect(okAppCheckRes.status).toBe(401);
    expect((await okAppCheckRes.json()) as { error: string }).toMatchObject({
      error: 'Authentication required.',
    });
  });

  it('4. Rejects unauthenticated access across protected endpoints and blocks image path traversal', async () => {
    const srv = await startTestApp();
    activeServers.push(srv);

    const protectedEndpoints: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/admin/status' },
      { method: 'POST', path: '/api/attempts' },
      { method: 'GET', path: '/api/student/progress/crs_1' },
      { method: 'POST', path: '/api/student/disputes' },
      { method: 'GET', path: '/api/admin/analytics/crs_1/export.csv' },
      { method: 'GET', path: '/api/admin/analytics/crs_1/export.pdf' },
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${srv.baseUrl}${ep.path}`, { method: ep.method });
      expect(res.status, `${ep.method} ${ep.path}`).toBe(401);
    }

    const unsignedImg = await fetch(`${srv.baseUrl}/api/images/img_1/display`);
    expect(unsignedImg.status).toBe(403);

    const traversalImg = await fetch(`${srv.baseUrl}/api/images/..%2Fetc/display`);
    expect(traversalImg.status).toBe(400);
  });

  it('5. Verifies all PWA icon assets, external theme-init script, and exact pixel dimensions', async () => {
    const publicDir = path.resolve(process.cwd(), 'web', 'public');
    expect(fs.existsSync(path.join(publicDir, 'icon.svg'))).toBe(true);
    expect(fs.existsSync(path.join(publicDir, 'theme-init.js'))).toBe(true);

    const expectedIcons: Array<{ file: string; width: number; height: number }> = [
      { file: 'pwa-192x192.png', width: 192, height: 192 },
      { file: 'pwa-512x512.png', width: 512, height: 512 },
      { file: 'pwa-maskable-512x512.png', width: 512, height: 512 },
      { file: 'apple-touch-icon.png', width: 180, height: 180 },
    ];

    for (const icon of expectedIcons) {
      const fullPath = path.join(publicDir, icon.file);
      expect(fs.existsSync(fullPath), `${icon.file} exists`).toBe(true);
      const meta = await sharp(fullPath).metadata();
      expect(meta.format).toBe('png');
      expect(meta.width).toBe(icon.width);
      expect(meta.height).toBe(icon.height);
    }
  });

  it('6. Verifies WCAG 2.1 AA text contrast ratios (>= 4.5:1) and reduced-motion enforcement', () => {
    // Light theme foreground/background pairs
    expect(contrastRatio('#1B1F2A', '#FAF7F0')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#5B6270', '#FAF7F0')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#80611C', '#FAF7F0')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#FFFFFF', '#14284B')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#8B1E2D', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#2F6B4F', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);

    // Dark theme foreground/background pairs
    expect(contrastRatio('#EDE6D6', '#0E1626')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#A6B0C3', '#152038')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#D4B062', '#152038')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#E06C75', '#152038')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#4FA37B', '#152038')).toBeGreaterThanOrEqual(4.5);

    const css = fs.readFileSync(path.resolve(process.cwd(), 'web/src/index.css'), 'utf8');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('animation-duration: 0.01ms !important');
    expect(css).toContain('transition-duration: 0.01ms !important');
    expect(css).toContain('scroll-behavior: auto !important');

    const heroTsx = fs.readFileSync(path.resolve(process.cwd(), 'web/src/components/auth/AnatomicalHero.tsx'), 'utf8');
    expect(heroTsx).not.toContain('requestAnimationFrame');
  });
});
