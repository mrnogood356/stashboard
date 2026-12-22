import { keptAcrossCatalogs } from './catalog-provider-switch.component';

describe('keptAcrossCatalogs', () => {
  it('keeps sort and words, and leaves categories and studios to their catalog', () => {
    expect(
      keptAcrossCatalogs(
        '/scenes',
        '?tags=a,b&tagNames=Anal,POV&mode=AND&sort=DATE&dir=DESC&exclude=trans&studios=s1&studioNames=S',
      ),
    ).toBe('/scenes?sort=DATE&dir=DESC&exclude=trans');
  });

  it('keeps a plain address plain', () => {
    expect(keptAcrossCatalogs('/scenes', '')).toBe('/scenes');
  });
});
