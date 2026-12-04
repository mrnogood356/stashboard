import express from 'express';
import request from 'supertest';
import {
  refuseCrossSiteWrites,
  resolveTrustProxy,
  responseCompression,
  securityHeaders,
  staticCacheControl,
} from './app.setup';

function appWith(env: NodeJS.ProcessEnv) {
  const app = express();
  app.use(securityHeaders(env));
  app.get('/', (_req, res) => {
    res.send('ok');
  });
  return app;
}

describe('securityHeaders', () => {
  it('sends the standard headers, with the CSP enforced by default', async () => {
    const response = await request(appWith({})).get('/').expect(200);

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(
      response.headers['content-security-policy-report-only'],
    ).toBeUndefined();
    const csp = response.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-hashes' 'sha256-");
    expect(csp).toContain("media-src 'self' blob:");
  });

  it('never sends HSTS or a resource policy that would block cast receivers', async () => {
    const response = await request(appWith({})).get('/').expect(200);

    expect(response.headers['strict-transport-security']).toBeUndefined();
    expect(response.headers['cross-origin-resource-policy']).toBeUndefined();
  });

  it('only reports, still enforces, or drops the CSP when asked', async () => {
    const reported = await request(
      appWith({ CONTENT_SECURITY_POLICY: 'report-only' }),
    ).get('/');
    expect(reported.headers['content-security-policy-report-only']).toContain(
      "default-src 'self'",
    );
    expect(reported.headers['content-security-policy']).toBeUndefined();

    const enforced = await request(
      appWith({ CONTENT_SECURITY_POLICY: 'enforce' }),
    ).get('/');
    expect(enforced.headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
    expect(
      enforced.headers['content-security-policy-report-only'],
    ).toBeUndefined();

    const off = await request(appWith({ CONTENT_SECURITY_POLICY: 'off' })).get(
      '/',
    );
    expect(off.headers['content-security-policy']).toBeUndefined();
    expect(off.headers['content-security-policy-report-only']).toBeUndefined();
  });

  it('allows dashboards to embed Stashboard when ALLOW_EMBEDDING=true', async () => {
    const response = await request(appWith({ ALLOW_EMBEDDING: 'true' })).get(
      '/',
    );

    expect(response.headers['x-frame-options']).toBeUndefined();
    expect(response.headers['content-security-policy']).not.toContain(
      'frame-ancestors',
    );
  });

  it('allows exactly the stylesheet loader Angular inlines', () => {
    const { createHash } =
      jest.requireActual<typeof import('node:crypto')>('node:crypto');
    const hash = createHash('sha256')
      .update("this.media='all'")
      .digest('base64');
    return request(appWith({}))
      .get('/')
      .expect((response) => {
        expect(response.headers['content-security-policy']).toContain(
          `'sha256-${hash}'`,
        );
      });
  });
});

describe('responseCompression', () => {
  const app = express();
  app.use(responseCompression());
  app.get('/data', (_req, res) => {
    res.json({ scenes: Array.from({ length: 200 }, (_, id) => ({ id })) });
  });
  app.get('/video', (_req, res) => {
    res.type('video/mp4').send(Buffer.alloc(4096));
  });

  it('gzips answers when the browser accepts it', async () => {
    const response = await request(app)
      .get('/data')
      .set('Accept-Encoding', 'gzip')
      .expect(200);
    expect(response.headers['content-encoding']).toBe('gzip');
    expect((response.body as { scenes: unknown[] }).scenes).toHaveLength(200);
  });

  it('sends video and byte ranges as they are', async () => {
    const video = await request(app)
      .get('/video')
      .set('Accept-Encoding', 'gzip')
      .expect(200);
    expect(video.headers['content-encoding']).toBeUndefined();

    const range = await request(app)
      .get('/data')
      .set('Accept-Encoding', 'gzip')
      .set('Range', 'bytes=0-10')
      .expect(200);
    expect(range.headers['content-encoding']).toBeUndefined();
  });
});

describe('resolveTrustProxy', () => {
  it('understands true, hop counts, lists, and off', () => {
    expect(resolveTrustProxy(undefined)).toBeUndefined();
    expect(resolveTrustProxy(' false ')).toBeUndefined();
    expect(resolveTrustProxy('TRUE')).toBe(true);
    expect(resolveTrustProxy('2')).toBe(2);
    expect(resolveTrustProxy('loopback, 172.16.0.0/12')).toBe(
      'loopback, 172.16.0.0/12',
    );
  });
});

describe('staticCacheControl', () => {
  it('keeps hashed bundles for good and checks everything else each time', () => {
    const forever = 'public, max-age=31536000, immutable';
    expect(staticCacheControl('/app/browser/main-WUR5SREH.js')).toBe(forever);
    expect(staticCacheControl('/app/browser/chunk-24RUGKQF.js')).toBe(forever);
    expect(staticCacheControl('/app/browser/styles-WNQN5DPV.css')).toBe(
      forever,
    );
    expect(
      staticCacheControl('/app/browser/media/primeicons-4GST5W3O.woff2'),
    ).toBe(forever);
    expect(staticCacheControl('/app/browser/index.html')).toBe('no-cache');
    expect(staticCacheControl('/app/browser/manifest.webmanifest')).toBe(
      'no-cache',
    );
    expect(staticCacheControl('/app/browser/icons/icon-192.png')).toBe(
      'no-cache',
    );
  });
});

describe('refuseCrossSiteWrites', () => {
  const app = express();
  app.use(refuseCrossSiteWrites());
  app.all('/api/thing', (_req, res) => {
    res.send('done');
  });
  app.post('/api/app-lock/lock', (_req, res) => {
    res.send('locked');
  });

  it('refuses a change sent from another app on the same host or site', async () => {
    for (const site of ['same-site', 'cross-site']) {
      await request(app)
        .post('/api/thing')
        .set('Sec-Fetch-Site', site)
        .expect(403);
    }
    await request(app)
      .delete('/api/thing')
      .set('Sec-Fetch-Site', 'same-site')
      .expect(403);
  });

  it('lets through its own pages, reads, and callers that aren’t browsers', async () => {
    await request(app)
      .post('/api/thing')
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(200);
    // Typed into the address bar, or a bookmark.
    await request(app)
      .post('/api/thing')
      .set('Sec-Fetch-Site', 'none')
      .expect(200);
    // Reading is fine from anywhere (cast receivers, other tabs).
    await request(app)
      .get('/api/thing')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(200);
    // Whisparr's webhook and scripts send neither header.
    await request(app).post('/api/thing').expect(200);
  });

  it('compares the Origin with its own address over plain HTTP', async () => {
    // No Sec-Fetch-Site over plain HTTP: another port on the same host.
    await request(app)
      .post('/api/thing')
      .set('Host', '192.168.1.10:3000')
      .set('Origin', 'http://192.168.1.10:8080')
      .expect(403);
    await request(app)
      .post('/api/thing')
      .set('Host', '192.168.1.10:3000')
      .set('Origin', 'null')
      .expect(403);
    // Its own pages.
    await request(app)
      .post('/api/thing')
      .set('Host', '192.168.1.10:3000')
      .set('Origin', 'http://192.168.1.10:3000')
      .expect(200);
    // The default port written out or not.
    await request(app)
      .post('/api/thing')
      .set('Host', 'stash.example.com:80')
      .set('Origin', 'http://stash.example.com')
      .expect(200);
    // Behind a proxy that rewrites Host to the container's name.
    await request(app)
      .post('/api/thing')
      .set('Host', 'stashboard:3000')
      .set('X-Forwarded-Host', 'stash.example.com')
      .set('Origin', 'https://stash.example.com')
      .expect(200);
    // A proxy that writes out the https default port.
    await request(app)
      .post('/api/thing')
      .set('Host', 'stashboard:3000')
      .set('X-Forwarded-Host', 'stash.example.com:443')
      .set('Origin', 'https://stash.example.com')
      .expect(200);
    // ...but :443 isn't the default for an http page.
    await request(app)
      .post('/api/thing')
      .set('Host', 'stashboard:3000')
      .set('X-Forwarded-Host', 'stash.example.com:443')
      .set('Origin', 'http://stash.example.com')
      .expect(403);
  });

  it('always lets the app lock itself, whatever Origin the phone sends', async () => {
    // An iPhone sends the lock as the app leaves, without the page's Origin.
    await request(app)
      .post('/api/app-lock/lock')
      .set('Host', '192.168.1.50:3005')
      .set('Origin', 'null')
      .expect(200);
    await request(app)
      .post('/api/app-lock/lock?x=1')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(200);
    // Nothing else on that path's neighbours.
    await request(app)
      .post('/api/thing')
      .set('Host', '192.168.1.50:3005')
      .set('Origin', 'null')
      .expect(403);
  });
});
