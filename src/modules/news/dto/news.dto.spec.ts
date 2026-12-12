import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateNewsDto } from './news.dto';

async function imageUrlErrors(imageUrl: string) {
  const dto = plainToInstance(CreateNewsDto, {
    title: 'Título',
    content: 'Contenido',
    category: 'novedad',
    published: true,
    pinned: false,
    imageUrl,
  });
  const errors = await validate(dto);
  return errors.filter((e) => e.property === 'imageUrl');
}

describe('CreateNewsDto.imageUrl', () => {
  it('acepta /news-images/<uuid>.webp', async () => {
    expect(
      await imageUrlErrors(
        '/news-images/3f2a1b4c-1d2e-4f3a-8b9c-0d1e2f3a4b5c.webp',
      ),
    ).toHaveLength(0);
  });

  it('rechaza /news-images/../x.png', async () => {
    expect(await imageUrlErrors('/news-images/../x.png')).toHaveLength(1);
  });

  it('rechaza /otra/ruta.png', async () => {
    expect(await imageUrlErrors('/otra/ruta.png')).toHaveLength(1);
  });

  it('sigue aceptando https://', async () => {
    expect(
      await imageUrlErrors('https://example.com/portada.jpg'),
    ).toHaveLength(0);
  });
});

async function pollErrors(poll: unknown, category = 'votacion') {
  const dto = plainToInstance(CreateNewsDto, {
    title: 'Votación',
    content: 'Elegí',
    category,
    published: true,
    pinned: false,
    poll,
  });
  const errors = await validate(dto);
  return errors.filter((e) => e.property === 'poll');
}

const poll = (options: string[]) => ({
  options,
  closesAt: null,
  minAccountAgeDays: 7,
  minResets: 0,
  minOnlineHours: 0,
});

describe('CreateNewsDto.poll', () => {
  it('acepta la categoría votación con 2 opciones', async () => {
    const dto = plainToInstance(CreateNewsDto, {
      title: 'Votación',
      content: 'Elegí',
      category: 'votacion',
      published: true,
      pinned: false,
      poll: poll(['Sí', 'No']),
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rechaza 1 opción', async () => {
    expect(await pollErrors(poll(['Sí']))).not.toHaveLength(0);
  });

  it('rechaza 7 opciones', async () => {
    expect(
      await pollErrors(poll(['1', '2', '3', '4', '5', '6', '7'])),
    ).not.toHaveLength(0);
  });

  it('rechaza una opción de 81 caracteres', async () => {
    expect(await pollErrors(poll(['a'.repeat(81), 'b']))).not.toHaveLength(0);
  });

  it('rechaza una opción con solo espacios', async () => {
    expect(await pollErrors(poll(['   ', 'b']))).not.toHaveLength(0);
  });

  it('rechaza requisitos fuera de rango', async () => {
    expect(
      await pollErrors({ ...poll(['a', 'b']), minAccountAgeDays: 366 }),
    ).not.toHaveLength(0);
    expect(
      await pollErrors({ ...poll(['a', 'b']), minResets: -1 }),
    ).not.toHaveLength(0);
  });

  it('allowReactions debe ser booleano', async () => {
    const dto = plainToInstance(CreateNewsDto, {
      title: 'Título',
      content: 'Contenido',
      category: 'novedad',
      published: true,
      pinned: false,
      allowReactions: 'si',
    });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toEqual(['allowReactions']);
  });
});
