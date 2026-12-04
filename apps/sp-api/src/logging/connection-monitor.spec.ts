import { EventEmitter } from 'node:events';
import { ConnectionMonitor, MANY_FROM_ONE } from './connection-monitor';

function setup(
  files: { files: number | null; limit: number | null } = {
    files: 40,
    limit: 1024,
  },
) {
  const server = new EventEmitter();
  const logger = { debug: jest.fn(), warn: jest.fn() };
  const monitor = new ConnectionMonitor(server as never, logger, () => files);
  monitor.start();
  monitor.stop();
  const connect = (address: string) => {
    const socket = Object.assign(new EventEmitter(), {
      remoteAddress: address,
    });
    server.emit('connection', socket);
    return socket;
  };
  return { logger, monitor, connect };
}

describe('ConnectionMonitor', () => {
  it('writes the connections open by address, and the files open', () => {
    const { logger, monitor, connect } = setup();
    connect('::ffff:192.168.3.2');
    connect('::ffff:192.168.3.2');
    connect('127.0.0.1');

    monitor.check();

    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(
      '3 connections open (2 from 192.168.3.2, 1 from 127.0.0.1); 40 files open of 1024 allowed',
    );
  });

  it('forgets a connection once it closes', () => {
    const { logger, monitor, connect } = setup();
    connect('192.168.3.2').emit('close');

    monitor.check();

    expect(logger.debug).toHaveBeenCalledWith(
      '0 connections open; 40 files open of 1024 allowed',
    );
  });

  it('warns once when one address holds many connections', () => {
    const { logger, monitor, connect } = setup();
    for (let i = 0; i < MANY_FROM_ONE; i++) {
      connect('192.168.3.2');
    }

    monitor.check();
    monitor.check();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toContain(
      `${MANY_FROM_ONE} from 192.168.3.2`,
    );
  });

  it('warns when the open-files limit is nearly used up', () => {
    const { logger, monitor } = setup({ files: 900, limit: 1024 });

    monitor.check();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('900 files open of 1024 allowed'),
    );
  });
});
