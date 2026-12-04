import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePromotionDto } from './dto/benefits.dto';

const base = {
  type: 'welcome',
  name: 'Lanzamiento',
  startsAt: '2026-01-01T10:00',
  endsAt: '2026-01-15T00:00',
  vipEnabled: true,
  vipMode: 'days',
  vipDays: 7,
  bonusPoints: 50,
};

async function errorsFor(overrides: Record<string, unknown>) {
  const errors = await validate(
    plainToInstance(CreatePromotionDto, { ...base, ...overrides }),
  );
  return errors.map((e) => e.property);
}

describe('CreatePromotionDto', () => {
  it('acepta fechas en hora del servidor sin zona', async () => {
    expect(await errorsFor({})).toEqual([]);
  });

  it('rechaza fechas con zona horaria', async () => {
    expect(await errorsFor({ startsAt: '2026-01-01T10:00Z' })).toEqual([
      'startsAt',
    ]);
  });

  it('rechaza 0 días de VIP', async () => {
    expect(await errorsFor({ vipDays: 0 })).toEqual(['vipDays']);
  });

  it('rechaza más de 65535 puntos', async () => {
    expect(await errorsFor({ bonusPoints: 70000 })).toEqual(['bonusPoints']);
  });

  it('rechaza un tipo desconocido', async () => {
    expect(await errorsFor({ type: 'otro' })).toEqual(['type']);
  });
});
