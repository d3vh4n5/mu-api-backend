import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { RankingService } from './ranking.service';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { RankingQueryDto } from './dto/ranking-query.dto';

@Controller('ranking')
@UseGuards(ApiKeyGuard)
export class RankingController {
  constructor(private readonly rankingService: RankingService) {}

  /** Top 10 de la portada. */
  @Get()
  findAll() {
    return this.rankingService.getRanking();
  }

  /** Página de ranking: filtro por clase, búsqueda por nombre y paginación. */
  @Get('list')
  list(@Query() query: RankingQueryDto) {
    return this.rankingService.list(query);
  }
}
