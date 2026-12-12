import {
  accountCutoff,
  checkEligibility,
  isPollClosed,
  isReaction,
  suspiciousVoteIds,
  tally,
  type VoterProfile,
} from './poll-rules';

const published = new Date('2026-12-12T15:00:00Z');
const noReqs = { minAccountAgeDays: 0, minResets: 0, minOnlineHours: 0 };

function voter(overrides: Partial<VoterProfile> = {}): VoterProfile {
  return {
    createdAt: new Date('2026-01-01T00:00:00Z'),
    onlineHours: 0,
    bestResets: 0,
    hasMasterReset: false,
    ...overrides,
  };
}

describe('poll-rules', () => {
  describe('antigüedad de la cuenta', () => {
    const reqs = { ...noReqs, minAccountAgeDays: 7 };

    it('el corte es la fecha de publicación menos N días', () => {
      expect(accountCutoff(published, 7).toISOString()).toBe(
        '2026-12-05T15:00:00.000Z',
      );
    });

    it('acepta una cuenta creada antes del corte', () => {
      expect(
        checkEligibility(
          reqs,
          published,
          voter({ createdAt: new Date('2026-12-05T14:00:00Z') }),
        ),
      ).toEqual({ ok: true });
    });

    it('rechaza una cuenta creada después del corte, con la fecha', () => {
      expect(
        checkEligibility(
          reqs,
          published,
          voter({ createdAt: new Date('2026-12-06T00:00:00Z') }),
        ),
      ).toEqual({
        ok: false,
        reason: 'Tu cuenta tiene que haberse creado antes del 05/12/2026',
      });
    });

    it('sin fecha de creación no puede votar si se pide antigüedad', () => {
      expect(
        checkEligibility(reqs, published, voter({ createdAt: null })),
      ).toEqual({
        ok: false,
        reason: 'No pudimos verificar la antigüedad de tu cuenta',
      });
    });

    it('con antigüedad 0, una cuenta creada después de publicar no vota', () => {
      expect(
        checkEligibility(
          noReqs,
          published,
          voter({ createdAt: new Date('2026-12-12T16:00:00Z') }),
        ),
      ).toEqual({
        ok: false,
        reason: 'Tu cuenta tiene que haberse creado antes del 12/12/2026',
      });
    });

    it('sin fecha de creación puede votar si no se pide antigüedad', () => {
      expect(
        checkEligibility(noReqs, published, voter({ createdAt: null })),
      ).toEqual({ ok: true });
    });
  });

  describe('resets y horas', () => {
    it('rechaza sin un personaje con los resets pedidos', () => {
      expect(
        checkEligibility(
          { ...noReqs, minResets: 3 },
          published,
          voter({ bestResets: 2 }),
        ),
      ).toEqual({
        ok: false,
        reason: 'Necesitás un personaje con al menos 3 resets',
      });
    });

    it('un master reset cumple el requisito de resets', () => {
      expect(
        checkEligibility(
          { ...noReqs, minResets: 3 },
          published,
          voter({ bestResets: 0, hasMasterReset: true }),
        ),
      ).toEqual({ ok: true });
    });

    it('rechaza con menos horas jugadas que las pedidas', () => {
      expect(
        checkEligibility(
          { ...noReqs, minOnlineHours: 10 },
          published,
          voter({ onlineHours: 9 }),
        ),
      ).toEqual({ ok: false, reason: 'Necesitás al menos 10 horas jugadas' });
    });

    it('informa primero la antigüedad, después resets, después horas', () => {
      const all = { minAccountAgeDays: 7, minResets: 3, minOnlineHours: 10 };
      const bad = voter({
        createdAt: new Date('2026-12-10T00:00:00Z'),
        bestResets: 0,
        onlineHours: 0,
      });
      expect(checkEligibility(all, published, bad)).toMatchObject({
        reason: expect.stringContaining('creado antes') as string,
      });
      expect(
        checkEligibility(all, published, {
          ...bad,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        }),
      ).toMatchObject({ reason: expect.stringContaining('resets') as string });
    });
  });

  it('una votación cierra cuando llega su fecha', () => {
    const now = new Date('2026-12-12T15:00:00Z');
    expect(isPollClosed(null, now)).toBe(false);
    expect(isPollClosed(new Date('2026-12-12T15:00:01Z'), now)).toBe(false);
    expect(isPollClosed(now, now)).toBe(true);
  });

  it('marca los votos que comparten IP web o IP de juego; null no coincide', () => {
    const ids = suspiciousVoteIds([
      { id: 1, webIp: 'a', gameIp: null },
      { id: 2, webIp: 'a', gameIp: 'x' },
      { id: 3, webIp: 'b', gameIp: 'x' },
      { id: 4, webIp: 'c', gameIp: null },
    ]);
    expect([...ids].sort()).toEqual([1, 2, 3]);
  });

  it('el conteo no incluye votos anulados', () => {
    expect(
      tally(
        [10, 11],
        [
          { optionId: 10, annulled: false },
          { optionId: 10, annulled: true },
          { optionId: 11, annulled: false },
        ],
      ),
    ).toEqual({
      total: 2,
      counts: [
        { optionId: 10, votes: 1 },
        { optionId: 11, votes: 1 },
      ],
    });
  });

  it('solo acepta los códigos de reacción conocidos', () => {
    expect(isReaction('fire')).toBe(true);
    expect(isReaction('💩')).toBe(false);
    expect(isReaction(null)).toBe(false);
  });
});
