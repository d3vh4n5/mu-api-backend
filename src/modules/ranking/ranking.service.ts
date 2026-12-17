import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from 'src/prisma/prisma.service';
import { classNameOf } from '../account/game-rules';
import { RANKING_CLASSES, RankingQueryDto } from './dto/ranking-query.dto';

type RankingRow = {
  Rank: bigint | number;
  Name: string;
  Class: number | null;
  cLevel: number | null;
  Resets: number;
  Guild: string | null;
  Online: number | boolean | null;
};

/**
 * Los baneados (ctl1_code 1 en la cuenta, CtlCode 1 en el personaje) aparecen
 * en el ranking; las cuentas admin y los personajes GM no.
 */
@Injectable()
export class RankingService {
  constructor(private readonly prisma: PrismaService) {}

  async getRanking() {
    const rows = await this.prisma.$queryRaw<
      {
        Name: string;
        Class: number | null;
        cLevel: number | null;
        Resets: number;
      }[]
    >`
      SELECT TOP 10
        C.Name,
        C.Class,
        C.cLevel,
        ISNULL(C.ResetCount, 0) AS Resets
      FROM Character C
      JOIN MEMB_INFO M
        ON C.AccountID = M.memb___id
      WHERE M.ctl1_code IN ('0', '1')
        AND C.CtlCode IN (0, 1)
      ORDER BY C.ResetCount DESC, C.cLevel DESC
    `;

    return rows.map((row) => ({ ...row, className: classNameOf(row.Class) }));
  }

  /**
   * Ranking completo paginado. La posición se calcula dentro del filtro de
   * clase (el #1 de los Elfos es 1 aunque no sea el #1 general) y no cambia
   * al buscar por nombre.
   */
  async list(query: RankingQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const offset = (page - 1) * pageSize;

    const base = query.class ? RANKING_CLASSES[query.class] : null;
    const classFilter =
      base === null ? Prisma.empty : Prisma.sql`AND C.Class / 16 = ${base}`;
    const searchFilter = query.search
      ? Prisma.sql`WHERE R.Name LIKE ${'%' + query.search + '%'}`
      : Prisma.empty;

    const ranked = Prisma.sql`
      WITH R AS (
        SELECT
          ROW_NUMBER() OVER (
            ORDER BY C.ResetCount DESC, C.cLevel DESC, C.Name ASC
          ) AS Rank,
          C.Name,
          C.Class,
          C.cLevel,
          ISNULL(C.ResetCount, 0) AS Resets,
          C.AccountID
        FROM Character C
        JOIN MEMB_INFO M
          ON C.AccountID = M.memb___id
        WHERE M.ctl1_code IN ('0', '1')
          AND C.CtlCode IN (0, 1)
          ${classFilter}
      )
    `;

    const [countRows, rows] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>`
        ${ranked}
        SELECT COUNT(*) AS total FROM R ${searchFilter}
      `,
      this.prisma.$queryRaw<RankingRow[]>`
        ${ranked}
        SELECT
          R.Rank,
          R.Name,
          R.Class,
          R.cLevel,
          R.Resets,
          GM.G_Name AS Guild,
          CAST(
            CASE WHEN S.ConnectStat = 1 AND AC.GameIDC = R.Name THEN 1 ELSE 0 END
            AS BIT
          ) AS Online
        FROM R
        LEFT JOIN GuildMember GM ON GM.Name = R.Name
        LEFT JOIN MEMB_STAT S ON S.memb___id = R.AccountID
        LEFT JOIN AccountCharacter AC ON AC.Id = R.AccountID
        ${searchFilter}
        ORDER BY R.Rank
        OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY
      `,
    ]);

    const total = Number(countRows[0]?.total ?? 0);

    return {
      items: rows.map((row) => ({
        rank: Number(row.Rank),
        name: row.Name,
        classCode: row.Class,
        className: classNameOf(row.Class),
        level: row.cLevel ?? 0,
        resets: row.Resets ?? 0,
        guild: row.Guild,
        online: Boolean(row.Online),
      })),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }
}
