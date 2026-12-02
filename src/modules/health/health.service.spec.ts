import { parseListeningPorts } from './health.service';

describe('parseListeningPorts', () => {
  it('devuelve solo los puertos TCP en LISTENING', () => {
    const out = [
      '',
      'Active Connections',
      '',
      '  Proto  Local Address          Foreign Address        State',
      '  TCP    0.0.0.0:44405          0.0.0.0:0              LISTENING',
      '  TCP    0.0.0.0:55970          0.0.0.0:0              LISTENING',
      '  TCP    127.0.0.1:55960        0.0.0.0:0              LISTENING',
      '  TCP    127.0.0.1:50123        127.0.0.1:55900        ESTABLISHED',
      '  TCP    [::]:55900             [::]:0                 LISTENING',
    ].join('\r\n');

    expect([...parseListeningPorts(out)].sort()).toEqual([
      44405, 55900, 55960, 55970,
    ]);
  });

  it('salida vacía → ningún puerto', () => {
    expect(parseListeningPorts('').size).toBe(0);
  });
});
