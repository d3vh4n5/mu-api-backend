los files orignales del server segun Gemini pudieron haber sido creados por "DarkHorse" o "Viciouz"

UPDATE [MuOnline99b].[dbo].[MEMB_INFO] SET ctl1_code = 0 WHERE memb___id = 'admin';
UPDATE [MuOnline99b].[dbo].Character SET CtlCode = 0 WHERE Name = 'Hanster';
-- 0 normal 1 ban 8 y 32 son admin. Pero el juego la da bola solo al archivo local.

## Autenticación web

Define `JWT_SECRET` en el entorno de la API. Como compatibilidad temporal,
también se acepta `AUTH_RESET_SECRET`.

Login:

```http
POST /api/v2/auth/login
Content-Type: application/json

{
	"login": "usuario-o-correo",
	"password": "contraseña"
}
```

La respuesta contiene `access_token`. En las rutas protegidas se envía como
`Authorization: Bearer <access_token>`. `GET /api/v2/auth/me` devuelve los
datos incluidos en el token y sirve para comprobar la sesión.

Para proteger una ruta por autenticación y rol, usa ambos guards:

```ts
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
```

Las cuentas con `ctl1_code` `8` o `32` reciben el rol `admin`; las demás
reciben `user` y las cuentas con `ctl1_code` `1` no pueden iniciar sesión.


Limpieza absoluta de docker:

docker stop mu_sql_docker
docker rm -f mu_sql_docker
docker volume rm api_mssql_data
docker system prune --volumes -f


Docker:
docker run -e "ACCEPT_EULA=Y" -e "MSSQL_SA_PASSWORD=MuOnline.2026.Docker!" -p 1433:1433 --name mu_sql_docker -d mcr.microsoft.com/mssql/server:2022-latest

docker cp database.sql mu_sql_docker:/var/opt/mssql/database.sql

En la consola de docker:

## Versión web del juego

La página del juego vive en el front (`https://mucampana.com/play`, solo admins por ahora). La API le da
los archivos y el puente (módulo `src/modules/game`):

| Ruta | Qué es |
|---|---|
| `/jugar/` | Solo con `GAME_SERVE_PAGE=true` (desarrollo local): build de `client-3d` con `npm run build:web`, en `PUBLIC_DIR/jugar`. Si no, redirige a `GAME_PAGE_URL` (o 404) |
| `/game/ws?port=N` | Puente WebSocket ↔ TCP al ConnectServer/GameServer (solo puertos permitidos) |
| `/game/data/client/*` | Data del cliente MU (pública, solo lectura) |
| `/game/data/server/*` | Solo `Terrain/*.att`, `Item/Item.txt` y `Monster/MonsterList.txt` de la config del server |

Variables (todas opcionales):

| Variable | Default | Uso |
|---|---|---|
| `MU_SERVER_HOST` | `127.0.0.1` | Adónde conecta el puente |
| `GAME_BRIDGE_PORTS` | `MU_PORT_CONNECT`,55900,55901 | Puertos permitidos |
| `GAME_MAX_PER_IP` | 5 | Conexiones simultáneas por IP real |
| `GAME_IDLE_SECONDS` | 300 | Corte por falta de tráfico |
| `GAME_ALLOWED_ORIGINS` | (vacío) | Orígenes que pueden abrir el puente y leer `/game/data` (CORS). Producción: `https://mucampana.com,https://www.mucampana.com`; local: `http://localhost:4321` |
| `GAME_SERVE_PAGE` | `false` | `true` sirve el build en `/jugar` (solo local) |
| `GAME_PAGE_URL` | (vacío) | Adónde redirige `/jugar` si no se sirve (ej. `https://mucampana.com/play`) |
| `GAME_CLIENT_DATA_DIR` | `PUBLIC_DIR/downloads/Mu99bClassic/Client/Data` | Data del cliente |
| `GAME_SERVER_DATA_DIR` | `../mu-server-config/Data` | Data de la config del server |

**Límite por IP del server:** el puente conecta cada IP real desde una dirección interna propia (`127.x.y.z`), así
`MaxConnectionPerIP` (5, en `ConnectServer.ini` y en `GameServerInfo - Common.dat`) vale por jugador y **no hay que
subirlo**. Solo funciona con la API y el server en la misma máquina (`MU_SERVER_HOST=127.x.x.x`); si no, el server ve
a todos con la IP de la API.

En los logs del server y en el panel, un jugador web figura con su dirección interna. El log `[Game]` muestra las dos:
`190.10.20.30 (127.45.12.7) → :55900 abierta`. Para banear a un jugador web por IP hay que bloquear la real en la API.

## VIP: catálogo de precios

`GET /api/v2/vip/plans` (público, sin key) devuelve precios, beneficios y el WhatsApp de pago.
Lo usan la página `/vip` del front y el bot de cobro.

- Se vende **un solo VIP**, que se acredita como `AccountLevel` 2 (`VIP_LEVEL`): los beneficios
  en el juego son los `_AL2` de la config del MU.
- Precios y duraciones (7, 15 y 30 días): `src/modules/vip/vip-plans.ts` (`PLANS`).
- Reglas de reset/PK de cada nivel: salen de `src/modules/account/game-rules.ts`.
- WhatsApp del bot: variable `VIP_WHATSAPP_NUMBER` (cualquier formato, se usan solo los dígitos).

```json
{
  "currency": "ARS",
  "paymentMethods": ["mercadopago"],
  "contact": { "whatsapp": "5491178252013", "whatsappUrl": "https://wa.me/5491178252013" },
  "plans": [
    { "level": 2, "name": "VIP", "summary": "...",
      "options": [{ "days": 7, "price": 2500 }, { "days": 15, "price": 4500 }, { "days": 30, "price": 7500 }],
      "benefits": { "experience": "x200", "drop": "60%", "resetLevel": 370, "resetPoint": 800,
                    "resetMoney": 3000000, "pkClearMoney": 1500000 } }
  ]
}
```

La web arma el link de WhatsApp con este texto (el bot puede parsearlo):
`Hola! Quiero pagar con Mercado Pago el VIP por 30 días para mi cuenta "usuario".`

## Captcha (Cloudflare Turnstile)

Protege de bots el login de la web, el registro y "olvidé mi contraseña". Lo valida la API
(`CaptchaGuard`); el front solo muestra el widget y reenvía el token en `x-captcha-token`.
Es invisible para casi todos: solo pide un clic si Cloudflare sospecha.

- Clientes directos (launcher, sin `SECRET_API_KEY`) no pasan por el captcha: los frena el
  rate limit por IP (login 10/min).
- Restablecer contraseña no lo necesita: solo funciona con el token secreto que llega por mail.
- Sin `TURNSTILE_SECRET_KEY` el captcha está desactivado (desarrollo).
- Si Cloudflare no responde, se rechaza (falla cerrado).

### Activarlo

1. En <https://dash.cloudflare.com> → **Turnstile** → *Add widget* (no hace falta tener el
   dominio en Cloudflare). Hostnames: `mucampana.com`, `www.mucampana.com`. Modo: **Managed**.
   Copiar la *site key* y la *secret key*.
2. **Primero el front**: en Vercel, variable `PUBLIC_TURNSTILE_SITE_KEY=<site key>` y volver a
   desplegar (se toma al compilar). Mientras la API no tenga la secret, el token se ignora.
3. **Después la API**: en el `.env` del VPS, `TURNSTILE_SECRET_KEY=<secret key>` y reiniciar
   (`net stop api-mu && net start api-mu`).
4. Probar en la web: login, registro y olvidé mi contraseña.

Al revés (secret en la API con el front sin widget) **nadie puede entrar desde la web**.
Para desactivarlo de urgencia: vaciar `TURNSTILE_SECRET_KEY` y reiniciar la API.

Claves de prueba de Cloudflare (desarrollo): site key `1x00000000000000000000AA`, secret que
siempre aprueba `1x0000000000000000000000000000000AA`, secret que siempre rechaza
`2x0000000000000000000000000000000AA`; token de prueba `XXXX.DUMMY.TOKEN.XXXX`.
