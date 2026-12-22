import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  type RequestSettingsResponse,
  UpdateRequestSettingsDto,
} from './dto/request-settings.dto';

const KEY = 'GLOBAL';

/**
 * What a request to Whisparr starts from (issue #194): the quality profile
 * the Want sheet preselects, and that Following's automatic requests use.
 */
@Injectable()
export class RequestSettingsService {
  private readonly logger = new Logger('RequestSettings');

  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<RequestSettingsResponse> {
    const row = await this.prisma.requestSettings.findUnique({
      where: { key: KEY },
    });
    return {
      defaultQualityProfileId: row?.defaultQualityProfileId ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  async update(
    body: UpdateRequestSettingsDto,
  ): Promise<RequestSettingsResponse> {
    const data = { defaultQualityProfileId: body.defaultQualityProfileId };
    const row = await this.prisma.requestSettings.upsert({
      where: { key: KEY },
      create: { key: KEY, ...data },
      update: data,
    });
    this.logger.log(
      row.defaultQualityProfileId === null
        ? 'Requests start from Whisparr’s first quality profile.'
        : `Requests start from Whisparr quality profile ${row.defaultQualityProfileId}.`,
    );
    return {
      defaultQualityProfileId: row.defaultQualityProfileId,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

/**
 * The profile a request starts from: the chosen default while Whisparr still
 * has it, else Whisparr's first. Null when Whisparr has none.
 */
export function startingQualityProfileId(
  profiles: ReadonlyArray<{ id: number }>,
  defaultId: number | null,
): number | null {
  if (defaultId !== null && profiles.some((p) => p.id === defaultId)) {
    return defaultId;
  }
  return profiles[0]?.id ?? null;
}
