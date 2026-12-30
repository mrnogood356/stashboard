import { IntegrationStatus } from '@prisma/client';
import { readDownloadClientConfig, usernameOf } from './download-client-config';

describe('readDownloadClientConfig', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    enabled: true,
    status: IntegrationStatus.CONFIGURED,
    baseUrl: ' http://client:1 ',
    apiKey: 'key',
    config: null,
    ...overrides,
  });
  const source = (rows: Record<string, unknown>) => ({
    integrationConfig: {
      findUnique: jest.fn(({ where }: { where: { type: string } }) =>
        Promise.resolve(rows[where.type] ?? null),
      ),
    },
  });

  it('uses SABnzbd when it’s ready, without reading NZBGet', async () => {
    const prisma = source({ SABNZBD: row(), NZBGET: row() });
    await expect(readDownloadClientConfig(prisma as never)).resolves.toEqual({
      baseUrl: 'http://client:1',
      apiKey: 'key',
      client: 'SABNZBD',
      username: null,
    });
    expect(prisma.integrationConfig.findUnique).toHaveBeenCalledTimes(1);
  });

  it('uses NZBGet, with its username, when SABnzbd isn’t ready', async () => {
    const prisma = source({
      SABNZBD: row({ enabled: false }),
      NZBGET: row({ config: { username: ' nzbget ' } }),
    });
    await expect(readDownloadClientConfig(prisma as never)).resolves.toEqual({
      baseUrl: 'http://client:1',
      apiKey: 'key',
      client: 'NZBGET',
      username: 'nzbget',
    });
  });

  it('never moves sends to NZBGet when SABnzbd is on but its test failed', async () => {
    const prisma = source({
      SABNZBD: row({ status: IntegrationStatus.ERROR }),
      NZBGET: row(),
    });
    await expect(readDownloadClientConfig(prisma as never)).resolves.toBeNull();
    await expect(
      readDownloadClientConfig(prisma as never, { tested: false }),
    ).resolves.toMatchObject({ client: 'SABNZBD' });
  });

  it('counts one whose last test failed only when asked to', async () => {
    const prisma = source({ NZBGET: row({ status: IntegrationStatus.ERROR }) });
    await expect(readDownloadClientConfig(prisma as never)).resolves.toBeNull();
    await expect(
      readDownloadClientConfig(prisma as never, { tested: false }),
    ).resolves.toMatchObject({ client: 'NZBGET' });
  });

  it('has none when neither is set up, or the database can’t be read', async () => {
    await expect(
      readDownloadClientConfig(source({}) as never),
    ).resolves.toBeNull();
    const failing = {
      integrationConfig: {
        findUnique: jest.fn().mockRejectedValue(new Error('db down')),
      },
    };
    await expect(readDownloadClientConfig(failing)).resolves.toBeNull();
  });

  it('takes no client, not NZBGet, when SABnzbd’s settings can’t be read', async () => {
    const prisma = {
      integrationConfig: {
        findUnique: jest.fn(({ where }: { where: { type: string } }) =>
          where.type === 'SABNZBD'
            ? Promise.reject(new Error('db busy'))
            : Promise.resolve(row()),
        ),
      },
    };
    await expect(readDownloadClientConfig(prisma as never)).resolves.toBeNull();
    expect(prisma.integrationConfig.findUnique).toHaveBeenCalledTimes(1);
  });

  it('reads a username only when it’s text', () => {
    expect(usernameOf({ username: 'a' })).toBe('a');
    expect(usernameOf({ username: '  ' })).toBeNull();
    expect(usernameOf(null)).toBeNull();
    expect(usernameOf({ username: 5 })).toBeNull();
  });
});
