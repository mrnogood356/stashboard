import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/** The most scenes one bulk request takes. */
export const BULK_REQUEST_LIMIT = 100;

/** Browse → Select: request every scene picked, with the request sheet's defaults. */
export class BulkSceneRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BULK_REQUEST_LIMIT)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(200, { each: true })
  stashIds!: string[];
}

export interface BulkSceneRequestResultDto {
  /** Added to Whisparr now. */
  requested: string[];
  /** Whisparr had them already (now monitored and searched for). */
  alreadyHad: string[];
  failed: Array<{ stashId: string; reason: string }>;
}
