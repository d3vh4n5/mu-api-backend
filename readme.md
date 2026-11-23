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

La API sirve el cliente 3D para jugar desde el navegador (módulo `src/modules/game`):

| Ruta | Qué es |
|---|---|
| `/jugar/` | El juego (build de `client-3d` con `npm run build:web`, en `PUBLIC_DIR/jugar`) |
| `/game/ws?port=N` | Puente WebSocket ↔ TCP al ConnectServer/GameServer (solo puertos permitidos) |
| `/game/data/client/*` | Data del cliente MU (pública, solo lectura) |
| `/game/data/server/*` | Solo `Terrain/*.att`, `Item/Item.txt` y `Monster/MonsterList.txt` de la config del server |

Variables (todas opcionales):

| Variable | Default | Uso |
|---|---|---|
| `MU_SERVER_HOST` | `127.0.0.1` | Adónde conecta el puente |
| `GAME_BRIDGE_PORTS` | `MU_PORT_CONNECT`,55900,55901 | Puertos permitidos |
| `GAME_MAX_PER_IP` | 4 | Conexiones simultáneas por IP real |
| `GAME_IDLE_SECONDS` | 300 | Corte por falta de tráfico |
| `GAME_ALLOWED_ORIGINS` | (vacío) | Orígenes extra además del mismo host (ej. `http://localhost:1420`) |
| `GAME_CLIENT_DATA_DIR` | `PUBLIC_DIR/downloads/Mu99bClassic/Client/Data` | Data del cliente |
| `GAME_SERVER_DATA_DIR` | `../mu-server-config/Data` | Data de la config del server |

**Importante:** con el puente, el ConnectServer y los GameServer ven a todos los jugadores web como `127.0.0.1`.
Subir `MaxConnectionPerIP` (hoy 5, p. ej. a 200) en `ConnectServer.ini` **y** en `GameServerInfo - Common.dat`
de cada GameServer; el límite por jugador lo aplica el puente. Revisar también `MaxConnectionPerHID`
(5): si el cliente web manda el mismo HID para todos, también los limita.
El log `[Game]` muestra la IP real de cada conexión.

## VIP: catálogo de precios

`GET /api/v2/vip/plans` (público, sin key) devuelve precios, beneficios y el WhatsApp de pago.
Lo usan la página `/vip` del front y el bot de cobro.

- Precios y duraciones: `src/modules/vip/vip-plans.ts` (`PLANS`).
- Reglas de reset/PK de cada nivel: salen de `src/modules/account/game-rules.ts`.
- WhatsApp del bot: variable `VIP_WHATSAPP_NUMBER` (cualquier formato, se usan solo los dígitos).

```json
{
  "currency": "ARS",
  "paymentMethods": ["mercadopago"],
  "contact": { "whatsapp": "5491178252013", "whatsappUrl": "https://wa.me/5491178252013" },
  "plans": [
    { "level": 1, "name": "VIP 1", "summary": "...",
      "options": [{ "days": 30, "price": 4500 }, { "days": 90, "price": 12000 }],
      "benefits": { "experience": "x120", "drop": "50%", "resetLevel": 390, "resetPoint": 500,
                    "resetMoney": 4000000, "pkClearMoney": 3000000 } }
  ]
}
```

La web arma el link de WhatsApp con este texto (el bot puede parsearlo):
`Hola! Quiero pagar con Mercado Pago el VIP 2 por 30 días para mi cuenta "usuario".`
