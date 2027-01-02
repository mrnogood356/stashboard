import { ValidationPipe } from '@nestjs/common';
import { LocalLibraryController } from './local-library.controller';
import type { LocalLibraryService } from './local-library.service';
import {
  UpdateLocalPerformerDto,
  UpdateLocalStudioDto,
} from './dto/local-library.dto';

describe('LocalLibraryController performer and studio edits', () => {
  const library = {
    updatePerformer: jest.fn().mockResolvedValue({ id: '7' }),
    updateStudio: jest.fn().mockResolvedValue({ id: '2' }),
  };
  const controller = new LocalLibraryController(
    library as unknown as LocalLibraryService,
  );
  const pipe = new ValidationPipe({ transform: true, whitelist: true });
  const validate = (metatype: unknown, value: unknown) =>
    pipe.transform(value, {
      type: 'body',
      metatype: metatype as never,
    }) as Promise<unknown>;

  beforeEach(() => jest.clearAllMocks());

  it('trims a performer’s details, clears blank text and drops blank or repeated names', async () => {
    const body = (await validate(UpdateLocalPerformerDto, {
      name: ' Ana B ',
      disambiguation: '  ',
      aliases: [' Annie ', '', 'Annie'],
      details: ' About her ',
      urls: [' https://example.com/ana '.trim()],
    })) as UpdateLocalPerformerDto;

    await controller.updatePerformer('7', body);

    expect(library.updatePerformer).toHaveBeenCalledWith('7', {
      name: 'Ana B',
      disambiguation: null,
      aliases: ['Annie'],
      gender: undefined,
      birthdate: undefined,
      deathDate: undefined,
      country: undefined,
      details: 'About her',
      urls: ['https://example.com/ana'],
      imageUrl: undefined,
    });
  });

  it('refuses a made-up date, a gender Stash doesn’t have and a link that isn’t one', async () => {
    await expect(
      validate(UpdateLocalPerformerDto, { birthdate: '1990-02-30' }),
    ).rejects.toThrow();
    await expect(
      validate(UpdateLocalPerformerDto, { gender: 'OTHER' }),
    ).rejects.toThrow();
    await expect(
      validate(UpdateLocalStudioDto, { urls: ['harbor.example'] }),
    ).rejects.toThrow();
    await expect(
      validate(UpdateLocalStudioDto, { imageUrl: 'file:///etc/passwd' }),
    ).rejects.toThrow();
  });

  it('refuses null for other names or links, and takes an empty list to clear them', async () => {
    await expect(
      validate(UpdateLocalPerformerDto, { aliases: null }),
    ).rejects.toThrow();
    await expect(
      validate(UpdateLocalStudioDto, { urls: null }),
    ).rejects.toThrow();
    await expect(
      validate(UpdateLocalPerformerDto, { aliases: [], urls: [] }),
    ).resolves.toEqual({ aliases: [], urls: [] });
  });

  it('passes a studio’s parent through, null included', async () => {
    const body = (await validate(UpdateLocalStudioDto, {
      parentId: null,
      details: '',
    })) as UpdateLocalStudioDto;

    await controller.updateStudio('2', body);

    expect(library.updateStudio).toHaveBeenCalledWith(
      '2',
      expect.objectContaining({ parentId: null, details: null }),
    );
  });
});
