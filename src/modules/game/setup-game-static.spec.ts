import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  gameStaticOptionsFromEnv,
  serverDataAllowed,
  setupGameStatic,
} from './setup-game-static';

@Module({})
class EmptyModule {}

describe('serverDataAllowed', () => {
  it('solo terreno, Item.txt, ItemValue.txt, MonsterList.txt, Move.txt y Gate.txt', () => {
    expect(serverDataAllowed('Item/ItemValue.txt')).toBe(true);
    expect(serverDataAllowed('Item/ItemDrop.txt')).toBe(false);
    expect(serverDataAllowed('Terrain/Terrain1.att')).toBe(true);
    expect(serverDataAllowed('terrain/TERRAIN1.ATT')).toBe(true);
    expect(serverDataAllowed('Item/Item.txt')).toBe(true);
    expect(serverDataAllowed('Monster/MonsterList.txt')).toBe(true);
    expect(serverDataAllowed('Move/Move.txt')).toBe(true);
    expect(serverDataAllowed('Move/Gate.txt')).toBe(true);
    expect(serverDataAllowed('Move/MoveSummon.txt')).toBe(false);
    expect(serverDataAllowed('Terrain/../Item/Item.txt')).toBe(false);
    expect(serverDataAllowed('GameServerInfo.dat')).toBe(false);
    expect(serverDataAllowed('Terrain/x.txt')).toBe(false);
    expect(serverDataAllowed('Shop/Shop0.txt')).toBe(false);
  });
});

describe('gameStaticOptionsFromEnv', () => {
  it('por defecto no sirve la página y no tiene orígenes extra', () => {
    expect(gameStaticOptionsFromEnv({})).toEqual({
      servePage: false,
      pageUrl: undefined,
      allowedOrigins: [],
    });
  });

  it('lee GAME_SERVE_PAGE, GAME_PAGE_URL y GAME_ALLOWED_ORIGINS', () => {
    expect(
      gameStaticOptionsFromEnv({
        GAME_SERVE_PAGE: 'true',
        GAME_PAGE_URL: 'https://mucampana.com/play',
        GAME_ALLOWED_ORIGINS: 'https://mucampana.com, http://localhost:4321',
      }),
    ).toEqual({
      servePage: true,
      pageUrl: 'https://mucampana.com/play',
      allowedOrigins: ['https://mucampana.com', 'http://localhost:4321'],
    });
  });
});

function makeDirs(root: string) {
  const page = join(root, 'jugar');
  const client = join(root, 'client');
  const server = join(root, 'server');
  for (const d of [
    page,
    join(client, 'Logo'),
    join(server, 'Item'),
    join(server, 'Shop'),
  ])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(page, 'index.html'), '<!doctype html><title>MU</title>');
  writeFileSync(join(client, 'Logo', 'x.OZJ'), Buffer.from([1, 2, 3]));
  writeFileSync(join(server, 'Item', 'Item.txt'), 'items');
  writeFileSync(join(server, 'Shop', 'Shop0.txt'), 'secreto');
  return { page, clientData: client, serverData: server };
}

describe('setupGameStatic sin la página', () => {
  let root: string;

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function appWith(pageUrl?: string) {
    root = mkdtempSync(join(tmpdir(), 'game-static-'));
    const app = await NestFactory.create<NestExpressApplication>(EmptyModule, {
      logger: false,
    });
    setupGameStatic(app, makeDirs(root), {
      servePage: false,
      pageUrl,
      allowedOrigins: [],
    });
    await app.init();
    return app;
  }

  it('redirige /jugar a la página del front', async () => {
    const app = await appWith('https://mucampana.com/play');
    const res = await request(app.getHttpServer()).get('/jugar/');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://mucampana.com/play');
    await app.close();
  });

  it('sin GAME_PAGE_URL, /jugar no existe', async () => {
    const app = await appWith();
    const res = await request(app.getHttpServer()).get('/jugar/');
    expect(res.status).toBe(404);
    // Los datos se siguen sirviendo.
    const data = await request(app.getHttpServer()).get(
      '/game/data/client/Logo/x.OZJ',
    );
    expect(data.status).toBe(200);
    await app.close();
  });
});

describe('setupGameStatic', () => {
  let root: string;
  let app: NestExpressApplication;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'game-static-'));
    app = await NestFactory.create<NestExpressApplication>(EmptyModule, {
      logger: false,
    });
    setupGameStatic(app, makeDirs(root), {
      servePage: true,
      allowedOrigins: ['https://mucampana.com'],
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('sirve la página del juego con una CSP que permite WebGL y el WebSocket', async () => {
    const res = await request(app.getHttpServer()).get('/jugar/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>MU</title>');
    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("connect-src 'self' ws: wss:");
    expect(csp).toContain("img-src 'self' blob: data:");
  });

  it('sirve la Data del cliente sin clave; el navegador la guarda y pregunta si cambió', async () => {
    const res = await request(app.getHttpServer()).get(
      '/game/data/client/Logo/x.OZJ',
    );
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, no-cache');
    const again = await request(app.getHttpServer())
      .get('/game/data/client/Logo/x.OZJ')
      .set('If-None-Match', res.headers.etag);
    expect(again.status).toBe(304);
  });

  it('del server solo sirve los archivos permitidos', async () => {
    const ok = await request(app.getHttpServer()).get(
      '/game/data/server/Item/Item.txt',
    );
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('items');
    const no = await request(app.getHttpServer()).get(
      '/game/data/server/Shop/Shop0.txt',
    );
    expect(no.status).toBe(404);
    const up = await request(app.getHttpServer()).get(
      '/game/data/server/Item/..%2F..%2Fjugar/index.html',
    );
    expect(up.status).toBe(404);
  });

  it('es solo lectura', async () => {
    const res = await request(app.getHttpServer()).post(
      '/game/data/client/Logo/x.OZJ',
    );
    expect(res.status).toBe(404);
  });

  it('permite leer la Data desde los orígenes permitidos (CORS)', async () => {
    for (const path of [
      '/game/data/client/Logo/x.OZJ',
      '/game/data/server/Item/Item.txt',
    ]) {
      const res = await request(app.getHttpServer())
        .get(path)
        .set('Origin', 'https://mucampana.com');
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(
        'https://mucampana.com',
      );
      expect(res.headers.vary).toMatch(/Origin/);
    }
  });

  it('no da CORS a otros orígenes', async () => {
    const res = await request(app.getHttpServer())
      .get('/game/data/client/Logo/x.OZJ')
      .set('Origin', 'https://otro.com');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
