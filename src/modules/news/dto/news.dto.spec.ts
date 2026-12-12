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
