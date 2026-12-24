import { logUnhandledRejections } from './unhandled-rejections';

describe('logUnhandledRejections', () => {
  it('logs a rejection nobody handled, with its stack, instead of stopping', () => {
    const logger = { error: jest.fn() };
    const on = jest.fn();
    const handler = logUnhandledRejections(logger, { on });

    expect(on).toHaveBeenCalledWith('unhandledRejection', handler);
    const error = new Error('database went away');
    handler(error);
    expect(logger.error).toHaveBeenCalledWith(
      'A background task failed and nothing handled it: database went away',
      error.stack,
    );
  });

  it('logs a rejection that is not an Error', () => {
    const logger = { error: jest.fn() };
    const handler = logUnhandledRejections(logger, { on: jest.fn() });

    handler('timeout');
    expect(logger.error).toHaveBeenCalledWith(
      'A background task failed and nothing handled it: timeout',
      undefined,
    );
  });

  it('logs a rejection that can’t be turned into text, without throwing', () => {
    const logger = { error: jest.fn() };
    const handler = logUnhandledRejections(logger, { on: jest.fn() });

    expect(() => handler(Object.create(null))).not.toThrow();
    expect(logger.error).toHaveBeenCalledWith(
      'A background task failed and nothing handled it: a value that can’t be shown',
      undefined,
    );
  });
});
