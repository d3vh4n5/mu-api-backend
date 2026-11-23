# Monitoreo y reinicio automático

Dos piezas que se complementan:

| Pieza | Qué cubre | Dónde corre |
|---|---|---|
| **Monitoreo externo** (UptimeRobot) | Avisa si se cae la web, la API, la base o cualquier servidor del MU, **incluso si se apaga el VPS entero** | Afuera (servicio gratuito) |
| **Watchdog** (`ops/watchdog/`) | Vuelve a abrir el GameServer, DataServer, etc. si se cierran | En el VPS, cada 1 minuto |

Los avisos llegan a un canal de Discord por webhook (watchdog y backups) y por mail o la
app del celular (UptimeRobot).

## 1. Canal de avisos en Discord

No hace falta tener el Discord oficial del server: alcanza con un servidor privado para el staff.

1. Discord → crear servidor → "Para mí y mis amigos" → por ejemplo "MU Staff".
2. Crear un canal `#alertas`.
3. Configuración del canal → Integraciones → Webhooks → Nuevo webhook → **Copiar URL**.

Esa URL es el `-WebhookUrl` del watchdog y del backup. Tratarla como una contraseña: con ella
cualquiera puede escribir en el canal.

## 2. Estado público: `GET /api/v2/health/status`

Sin key. Responde **200** si todo anda y **503** si algo está caído:

```json
{
  "ok": false,
  "checkedAt": "2026-11-23T05:00:00.000Z",
  "checks": {
    "database": "up",
    "connectServer": "up",
    "dataServer": "up",
    "joinServer": "up",
    "gameServer1": "up",
    "gameServer2": "down"
  }
}
```

Los servidores se chequean abriendo una conexión a sus puertos (`MU_PORT_*` del `.env`;
`MU_PORT_GAME2=0` si no hay segundo GameServer). Si la API no responde, el monitoreo también
lo detecta (no hay respuesta).

## 3. Monitoreo externo con UptimeRobot

1. Crear cuenta gratis en <https://uptimerobot.com> con el mail del server.
2. Instalar la app de UptimeRobot en el celular para recibir las notificaciones.
3. **Add New Monitor**, uno por fila:

| Tipo | Nombre | URL / IP | Detecta |
|---|---|---|---|
| HTTP(s) | MU - Estado | `https://api.mucampana.com/api/v2/health/status` | API, base y todos los servidores del MU (falla con 503) |
| HTTP(s) | MU - Web | `https://mucampana.com` | La web (Vercel) |
| Port | MU - ConnectServer | `93.127.142.139`, puerto `44405` | Que los jugadores puedan conectarse desde afuera (firewall, red del VPS) |

Intervalo: 5 minutos (el mínimo del plan gratis). En cada monitor, activar los avisos por
mail y por la app. Opcional: una página pública de estado (Status Pages) para los jugadores.

Para probarlo: cerrar un GameServer (con el watchdog en pausa, ver abajo) y esperar el aviso.

## 4. Watchdog en el VPS

`ops/watchdog/mu-watchdog.ps1` corre cada 1 minuto y:

- Lee los procesos de `C:\MuServer99B\StartUp\StartUp.xml` (los `Run="true"`), en el mismo
  orden y con el mismo `Delay` que al arrancar el server.
- Si alguno no está abierto, lo abre y avisa a Discord.
- Si uno se cae **3 veces en 15 minutos**, deja de reabrirlo (algo está roto: reabrirlo sin
  fin no ayuda) y avisa. Vuelve a intentarlo cuando pasan los 15 minutos.
- No detecta servidores **colgados** (abiertos pero sin responder): eso lo avisa UptimeRobot
  con `/health/status`, y hay que reiniciarlos a mano.

### Instalación

En el VPS, **iniciar sesión con el usuario que abre los servidores**, abrir PowerShell como
Administrador:

```powershell
cd C:\API\ops\watchdog
.\install-watchdog-task.ps1 -WebhookUrl 'https://discord.com/api/webhooks/...'
```

Esto:

1. Crea la tarea **MU - Watchdog servidores** (se ve en `taskschd.msc`): al iniciar sesión y
   cada 1 minuto, mientras la sesión esté abierta.
2. Desactiva el cartel de Windows "*GameServer.exe dejó de funcionar*". Con ese cartel abierto
   el proceso caído sigue existiendo hasta que alguien toca "Cerrar", y el watchdog no se
   entera. Para dejarlo como estaba: `-KeepErrorDialogs`.

### Requisitos importantes

- **Por RDP, desconectarse (cerrar la ventana del escritorio remoto), nunca "Cerrar sesión".**
  La tarea corre en tu sesión para que los servidores reabiertos aparezcan en tu escritorio
  como siempre; si cerrás la sesión, no hay watchdog.
- **Si el VPS se reinicia**, nada arranca hasta que alguien inicie sesión. Opcional: activar el
  inicio de sesión automático con [Autologon de Sysinternals](https://learn.microsoft.com/sysinternals/downloads/autologon);
  al iniciar la sesión, el watchdog abre todos los servidores en orden. Ojo: deja la clave
  guardada (cifrada) en el VPS.

### Mantenimiento (cerrar los servidores a propósito)

Si cerrás un servidor sin avisarle, **el watchdog lo vuelve a abrir al minuto**. Antes de
cerrar algo:

```powershell
New-Item C:\MuServer99B\Watchdog\PAUSA        # pausa el watchdog
# ... mantenimiento, actualizar archivos, etc. ...
Remove-Item C:\MuServer99B\Watchdog\PAUSA     # lo reactiva (abre lo que esté cerrado)
```

Log: `C:\MuServer99B\Watchdog\watchdog.log`.

### Si cambian las rutas

El watchdog usa las rutas de `StartUp.xml`. Si se agrega o quita un GameServer, alcanza con
editar `StartUp.xml` (y `MU_PORT_GAME2` en el `.env` de la API para `/health/status`).
