import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import helmet from 'helmet';
import { getPublicDir } from '../../downloads/setup-downloads';

/**
 * Versión web del juego. La página vive en el front (mucampana.com/play); la API sirve los archivos
 * y el puente /game/ws:
 *  - /jugar/              → el build web del cliente 3D (PUBLIC_DIR/jugar), solo con GAME_SERVE_PAGE=true
 *                           (desarrollo local); si no, redirige a GAME_PAGE_URL o da 404
 *  - /game/data/client/*  → la Data del cliente MU (la que ya publica Client Tools para el Launcher)
 *  - /game/data/server/*  → solo terreno, Item.txt, MonsterList.txt, Move.txt y Gate.txt de la config del server
 * Los datos son públicos y de solo lectura (el navegador no puede guardar la x-api-key de /downloads),
 * con CORS para los orígenes de GAME_ALLOWED_ORIGINS.
 */
export interface GameStaticDirs {
  page: string;
  clientData: string;
  serverData: string;
}

export function gameStaticDirsFromEnv(env: NodeJS.ProcessEnv): GameStaticDirs {
  const pub = getPublicDir();
  return {
    page: join(pub, 'jugar'),
    clientData:
      env.GAME_CLIENT_DATA_DIR ||
      join(pub, 'downloads', 'Mu99bClassic', 'Client', 'Data'),
    serverData:
      env.GAME_SERVER_DATA_DIR ||
      join(process.cwd(), '..', 'mu-server-config', 'Data'),
  };
}

export interface GameStaticOptions {
  /** Servir el build en /jugar (solo para desarrollo local; en producción la página está en el front). */
  servePage: boolean;
  /** Adónde redirigir /jugar cuando no se sirve la página. */
  pageUrl?: string;
  /** Orígenes que pueden leer /game/data con fetch (CORS). */
  allowedOrigins: string[];
}

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function gameStaticOptionsFromEnv(
  env: NodeJS.ProcessEnv,
): GameStaticOptions {
  return {
    servePage: env.GAME_SERVE_PAGE === 'true',
    pageUrl: env.GAME_PAGE_URL || undefined,
    allowedOrigins: list(env.GAME_ALLOWED_ORIGINS),
  };
}

const SERVER_FILES = [
  /^terrain\/[a-z0-9_]+\.att$/,
  /^item\/item(value)?\.txt$/,
  /^monster\/monsterlist\.txt$/,
  /^move\/(move|gate)\.txt$/,
];

/** ¿Se puede publicar este archivo de la config del server? (ruta relativa con `/`) */
export function serverDataAllowed(relPath: string): boolean {
  const p = relPath.toLowerCase();
  if (posix.normalize(p) !== p || p.includes('..')) return false;
  return SERVER_FILES.some((re) => re.test(p));
}

/** CSP de la página: WebGL con texturas en blob:/data:, workers y el WebSocket del puente. */
const PAGE_CSP = {
  directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'blob:', 'data:'],
    connectSrc: ["'self'", 'ws:', 'wss:', 'blob:', 'data:'],
    workerSrc: ["'self'", 'blob:'],
    // Música del cliente (mp3 leído y reproducido desde blob:).
    mediaSrc: ["'self'", 'blob:'],
    // En local la página va por http.
    upgradeInsecureRequests: null,
  },
};

/**
 * La Data cambia con las actualizaciones del cliente (un mapa nuevo): el navegador la guarda, pero siempre pregunta
 * si cambió (ETag → 304). Con un max-age se quedaba con la vieja hasta que venciera.
 */
const revalidate = (res: Response) =>
  res.setHeader('Cache-Control', 'public, no-cache');

export function setupGameStatic(
  app: NestExpressApplication,
  dirs: GameStaticDirs,
  opts: GameStaticOptions,
): void {
  const logger = new Logger('GameStatic');
  for (const [name, dir] of Object.entries(dirs) as [string, string][]) {
    if (name === 'page' && !opts.servePage) continue;
    if (!existsSync(dir))
      logger.warn(`No existe ${dir} (${name}): la versión web no va a andar`);
  }

  const readOnly = (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    res.status(404).end();
  };

  const allowed = new Set(opts.allowedOrigins);
  const cors = (req: Request, res: Response, next: NextFunction) => {
    res.vary('Origin');
    const origin = req.headers.origin;
    if (origin && allowed.has(origin))
      res.setHeader('Access-Control-Allow-Origin', origin);
    next();
  };

  if (opts.servePage) {
    app.use(
      '/jugar',
      helmet({
        contentSecurityPolicy: PAGE_CSP,
        strictTransportSecurity: false,
      }),
      express.static(dirs.page, { index: 'index.html', dotfiles: 'ignore' }),
    );
  } else if (opts.pageUrl) {
    const pageUrl = opts.pageUrl;
    app.use('/jugar', (_req: Request, res: Response) =>
      res.redirect(302, pageUrl),
    );
  }

  app.use(
    '/game/data/client',
    readOnly,
    cors,
    express.static(dirs.clientData, {
      index: false,
      dotfiles: 'ignore',
      setHeaders: revalidate,
      fallthrough: false,
    }),
  );

  app.use(
    '/game/data/server',
    readOnly,
    cors,
    (req: Request, res: Response, next: NextFunction) => {
      let rel: string;
      try {
        rel = decodeURIComponent(req.path).replace(/^\/+/, '');
      } catch {
        return void res.status(404).end();
      }
      if (!serverDataAllowed(rel)) return void res.status(404).end();
      next();
    },
    express.static(dirs.serverData, {
      index: false,
      dotfiles: 'ignore',
      setHeaders: revalidate,
      fallthrough: false,
    }),
  );
}
