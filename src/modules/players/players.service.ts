import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

/**
 * Cupo total de la barra de carga de la web: ServerMaxUserNumber (50) de
 * "GameServerInfo - Common.dat", con un solo GameServer activo. Si se prende
 * otro o cambia el cupo, se ajusta con SERVER_MAX_USERS.
 */
export function serverCapacity(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.SERVER_MAX_USERS);
  return Number.isInteger(value) && value > 0 ? value : 50;
}

@Injectable()
export class PlayersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAllOnline() {
    const count = await this.prisma.mEMB_STAT.count({
      where: {
        ConnectStat: 1,
      },
    });
    return {
      online: count,
      max: serverCapacity(),
    };
  }
}
