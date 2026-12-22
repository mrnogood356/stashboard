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
      movieRootFolderPath: row?.movieRootFolderPath ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  async update(
    body: UpdateRequestSettingsDto,
  ): Promise<RequestSettingsResponse> {
    // Only what was sent changes: each setting is saved on its own.
    const data: {
      defaultQualityProfileId?: number | null;
      movieRootFolderPath?: string | null;
    } = {};
    if (body.defaultQualityProfileId !== undefined) {
      data.defaultQualityProfileId = body.defaultQualityProfileId;
    }
    if (body.movieRootFolderPath !== undefined) {
      data.movieRootFolderPath = body.movieRootFolderPath?.trim() || null;
    }
    const row = await this.prisma.requestSettings.upsert({
      where: { key: KEY },
      create: { key: KEY, ...data },
      update: data,
    });
    if (data.defaultQualityProfileId !== undefined) {
      this.logger.log(
        row.defaultQualityProfileId === null
          ? 'Requests start from Whisparr’s first quality profile.'
          : `Requests start from Whisparr quality profile ${row.defaultQualityProfileId}.`,
      );
    }
    if (data.movieRootFolderPath !== undefined) {
      this.logger.log(
        row.movieRootFolderPath === null
          ? 'Movies start from Whisparr’s first root folder.'
          : `Movies start from Whisparr root folder ${row.movieRootFolderPath}.`,
      );
    }
    return {
      defaultQualityProfileId: row.defaultQualityProfileId,
      movieRootFolderPath: row.movieRootFolderPath,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

/**
 * The folder a movie request starts from: the chosen one while Whisparr
 * still has it and can reach it, else null (the sheet takes Whisparr's first).
 */
export function startingMovieRootFolder(
  folders: ReadonlyArray<{ path: string; accessible: boolean }>,
  chosen: string | null,
): string | null {
  return chosen !== null &&
    folders.some((folder) => folder.path === chosen && folder.accessible)
    ? chosen
    : null;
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
