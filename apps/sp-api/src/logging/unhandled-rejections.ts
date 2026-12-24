import { Logger } from '@nestjs/common';

/**
 * Keeps the server up when background work that nobody waits for fails.
 * Node stops the process on an unhandled rejection; once Stashboard is
 * serving, one failed refresh isn't worth that, so it's logged with its
 * stack instead. Registered only after startup, so a failed start still
 * stops the app.
 */
export function logUnhandledRejections(
  logger: Pick<Logger, 'error'> = new Logger('Unhandled'),
  target: Pick<NodeJS.Process, 'on'> = process,
): (reason: unknown) => void {
  const onRejection = (reason: unknown) => {
    logger.error(
      `A background task failed and nothing handled it: ${describeReason(reason)}`,
      reason instanceof Error ? reason.stack : undefined,
    );
  };
  target.on('unhandledRejection', onRejection);
  return onRejection;
}

/** The reason in words; never throws, or the listener would stop the server itself. */
function describeReason(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.message;
  }
  try {
    return String(reason);
  } catch {
    return 'a value that can’t be shown';
  }
}
