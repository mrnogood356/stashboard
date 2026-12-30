import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, validateSync } from 'class-validator';
import {
  FeedQueryDto,
  UpdateLocalSceneDto,
  isCalendarDate,
} from './local-library.dto';

const errorsFor = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(UpdateLocalSceneDto, body))).map(
    (error) => error.property,
  );

describe('UpdateLocalSceneDto', () => {
  it('takes only real calendar days as a release date, and null to clear it', async () => {
    expect(await errorsFor({ date: '2024-02-29' })).toEqual([]);
    expect(await errorsFor({ date: null })).toEqual([]);
    expect(await errorsFor({ date: '2025-02-29' })).toEqual(['date']);
    expect(await errorsFor({ date: '2025-02-30' })).toEqual(['date']);
    expect(await errorsFor({ date: '2025-99-99' })).toEqual(['date']);
    expect(await errorsFor({ date: '2 Jan 2025' })).toEqual(['date']);
  });

  it('checks a production date the same way', async () => {
    expect(await errorsFor({ productionDate: '2024-02-29' })).toEqual([]);
    expect(await errorsFor({ productionDate: null })).toEqual([]);
    expect(await errorsFor({ productionDate: '2025-02-30' })).toEqual([
      'productionDate',
    ]);
  });

  it('knows leap years', () => {
    expect(isCalendarDate('2000-02-29')).toBe(true);
    expect(isCalendarDate('1900-02-29')).toBe(false);
    expect(isCalendarDate('2025-12-31')).toBe(true);
    expect(isCalendarDate('2025-13-01')).toBe(false);
    // Early years are years too, not 1900–1999.
    expect(isCalendarDate('0096-02-29')).toBe(true);
    expect(isCalendarDate('0097-02-29')).toBe(false);
  });
});

describe('FeedQueryDto', () => {
  const check = (query: Record<string, string>) => {
    const dto = plainToInstance(FeedQueryDto, query);
    return { dto, errors: validateSync(dto) };
  };

  it('reads the feed’s narrowing from the query', () => {
    const { dto, errors } = check({
      unwatched: 'true',
      minStars: '4',
      performerId: '12',
      studioId: '3',
      tagId: '45',
    });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({
      unwatched: true,
      minStars: 4,
      performerId: '12',
      studioId: '3',
      tagId: '45',
    });
  });

  it('turns down stars out of range and ids that aren’t Stash ids', () => {
    expect(check({ minStars: '6' }).errors).not.toEqual([]);
    expect(check({ minStars: '0' }).errors).not.toEqual([]);
    expect(check({ performerId: '1 OR 1' }).errors).not.toEqual([]);
    expect(check({ unwatched: 'false' }).dto.unwatched).toBe(false);
  });
});
