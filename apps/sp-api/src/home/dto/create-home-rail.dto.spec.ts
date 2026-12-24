import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, validateSync } from 'class-validator';
import { CreateHomeRailDto, UpdateHomeRailDto } from './create-home-rail.dto';

function catalogRow(catalog: unknown) {
  return plainToInstance(CreateHomeRailDto, {
    source: 'STASHDB',
    title: 'Row',
    config: { catalog, sort: 'DATE', direction: 'DESC', limit: 16 },
  });
}

describe('CreateHomeRailDto catalog', () => {
  it('takes a catalog in any letter case', async () => {
    const dto = catalogRow(' theporndb ');

    expect(await validate(dto)).toEqual([]);
    expect(dto.config.catalog).toBe('THEPORNDB');
  });

  it('takes no catalog for the main one', async () => {
    expect(await validate(catalogRow(null))).toEqual([]);
    expect(await validate(catalogRow(undefined))).toEqual([]);
  });

  it('refuses a name that is not a catalog', async () => {
    expect(await validate(catalogRow('NOT_A_CATALOG'))).not.toEqual([]);
  });
});

describe('Home row titles', () => {
  const row = (title: unknown) => ({
    source: 'STASHDB',
    title,
    enabled: true,
    config: { sort: 'DATE', direction: 'DESC', limit: 12 },
  });
  const titleErrors = (dto: new () => object, title: unknown) =>
    validateSync(plainToInstance(dto, row(title))).filter(
      (error) => error.property === 'title',
    );

  it('refuses a title of only spaces, which would be saved empty', () => {
    for (const dto of [CreateHomeRailDto, UpdateHomeRailDto]) {
      expect(titleErrors(dto, '   ')).not.toHaveLength(0);
    }
  });

  it('keeps a real title, trimmed', () => {
    const dto = plainToInstance(CreateHomeRailDto, row('  Taboo Heat  '));
    expect(dto.title).toBe('Taboo Heat');
    expect(titleErrors(CreateHomeRailDto, '  Taboo Heat  ')).toHaveLength(0);
  });
});
