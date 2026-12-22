import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateHomeRailDto } from './create-home-rail.dto';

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
