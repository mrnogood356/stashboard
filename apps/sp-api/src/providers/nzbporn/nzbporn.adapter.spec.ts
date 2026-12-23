import { BadGatewayException, Logger } from '@nestjs/common';
import {
  NzbpornAdapter,
  newznabError,
  parseNewznabPage,
} from './nzbporn.adapter';

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/">
<channel>
  <newznab:response offset="0" total="1234"/>
  <item>
    <title>AVErotica.Becca.Dress.XXX.720p.MP4-LEWD</title>
    <guid isPermaLink="true">https://api.nzbporn.org/details/abc123</guid>
    <link>https://api.nzbporn.org/getnzb/abc123.nzb&amp;i=1&amp;r=SECRET</link>
    <pubDate>Mon, 21 Dec 2026 10:00:00 +0000</pubDate>
    <category>XXX &gt; x264</category>
    <enclosure url="https://api.nzbporn.org/getnzb/abc123.nzb?r=SECRET" length="1048576" type="application/x-nzb"/>
    <newznab:attr name="category" value="6040"/>
    <newznab:attr name="size" value="2097152"/>
    <newznab:attr name="guid" value="abc123"/>
  </item>
  <item>
    <title><![CDATA[Site.Scene & Friends.XXX.1080p]]></title>
    <guid>https://api.nzbporn.org/details/def456</guid>
    <link>https://api.nzbporn.org/getnzb/def456.nzb</link>
  </item>
  <item>
    <guid>no-title</guid>
  </item>
</channel>
</rss>`;

const NZB =
  '<?xml version="1.0"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"></nzb>';

describe('parseNewznabPage', () => {
  it('reads each release’s name, id, size, time, category and NZB link', () => {
    const page = parseNewznabPage(RSS);

    expect(page.total).toBe(1234);
    expect(page.releases).toEqual([
      {
        id: 'abc123',
        title: 'AVErotica.Becca.Dress.XXX.720p.MP4-LEWD',
        size: 2097152,
        postedAt: '2026-12-21T10:00:00.000Z',
        category: 'XXX > x264',
        nzbUrl: 'https://api.nzbporn.org/getnzb/abc123.nzb?r=SECRET',
      },
      {
        // Its id from the end of its <guid>; CDATA and entities read.
        id: 'def456',
        title: 'Site.Scene & Friends.XXX.1080p',
        size: null,
        postedAt: null,
        category: null,
        nzbUrl: 'https://api.nzbporn.org/getnzb/def456.nzb',
      },
    ]);
  });

  it('reads a Newznab error answer', () => {
    expect(
      newznabError(
        '<error code="100" description="Incorrect user credentials" />',
      ),
    ).toBe('Incorrect user credentials');
    expect(newznabError(RSS)).toBeNull();
  });
});

describe('NzbpornAdapter', () => {
  const config = { baseUrl: 'https://api.nzbporn.org/', apiKey: ' key ' };
  let adapter: NzbpornAdapter;
  let originalFetch: typeof fetch;
  const fetchMock = jest.fn();

  beforeAll(() => {
    originalFetch = global.fetch;
    Object.assign(global, { fetch: fetchMock });
  });

  afterAll(() => {
    Object.assign(global, { fetch: originalFetch });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    adapter = new NzbpornAdapter();
  });

  it('searches with the key in the query, as Newznab has it, and never logs the key', async () => {
    fetchMock.mockResolvedValue(new Response(RSS, { status: 200 }));
    const debug = jest.spyOn(Logger.prototype, 'debug');

    const page = await adapter.list(config, {
      query: 'becca',
      category: 6040,
      offset: 50,
    });

    expect(page.releases).toHaveLength(2);
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe('https://api.nzbporn.org/api');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      t: 'search',
      cat: '6040',
      limit: '50',
      offset: '50',
      q: 'becca',
      apikey: 'key',
    });
    expect(JSON.stringify(debug.mock.calls)).not.toContain('key&');
    expect(JSON.stringify(debug.mock.calls)).not.toContain('apikey');
  });

  it('says plainly when nzbporn refuses the key', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        '<error code="100" description="Incorrect user credentials" />',
        {
          status: 200,
        },
      ),
    );

    await expect(adapter.testConnection(config)).rejects.toThrow(
      'nzbporn refused the API key. Check it in Settings → Integrations.',
    );
  });

  it('refuses an answer that isn’t a release list', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>login</html>', { status: 200 }),
    );

    await expect(adapter.list(config)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('fetches an NZB from the link nzbporn listed, on its own site', async () => {
    fetchMock.mockResolvedValue(
      new Response(NZB, {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="becca.nzb"' },
      }),
    );

    const nzb = await adapter.fetchNzb(config, {
      id: 'abc123',
      nzbUrl: 'https://api.nzbporn.org/getnzb/abc123.nzb?r=SECRET',
    });

    expect(nzb.fileName).toBe('becca.nzb');
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.pathname).toBe('/getnzb/abc123.nzb');
    expect(url.searchParams.get('apikey')).toBe('key');
  });

  it('fetches by id instead of a listed link on another site, which would be sent the key', async () => {
    fetchMock.mockResolvedValue(new Response(NZB, { status: 200 }));

    await adapter.fetchNzb(config, {
      id: 'abc123',
      nzbUrl: 'https://evil.example/steal',
    });

    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.host).toBe('api.nzbporn.org');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      t: 'get',
      id: 'abc123',
      apikey: 'key',
    });
  });

  it('says why when nzbporn answers with an error instead of an NZB', async () => {
    fetchMock.mockResolvedValue(
      new Response('<error code="300" description="No such item" />', {
        status: 200,
      }),
    );

    await expect(adapter.fetchNzb(config, { id: 'gone' })).rejects.toThrow(
      'nzbporn didn’t hand over the NZB: No such item',
    );
  });
});
