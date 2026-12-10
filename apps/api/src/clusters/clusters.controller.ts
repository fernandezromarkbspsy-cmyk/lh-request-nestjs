import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('clusters')
@Controller()
export class ClustersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('clusters')
  async search(@Query('search') search?: string) {
    const term = (search ?? '').trim();
    if (term.length < 3) {
      return { data: [] };
    }
    // Prisma parameterises LIKE, so % and _ in the term are escaped by the driver
    // only when `contains` is used. Use contains, never a hand-built pattern.
    const rows = await this.prisma.cluster.findMany({
      where: {
        active: true,
        OR: [
          { clusterName: { contains: term, mode: 'insensitive' } },
          { hubName: { contains: term, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        clusterName: true,
        hubName: true,
        region: true,
        dockNumber: true,
        backlogs: true,
        backlogsTs: true,
      },
      orderBy: { clusterName: 'asc' },
      take: 12,
    });
    return { data: rows };
  }

  @Get('config/cluster-mappings')
  async mappings() {
    const rows = await this.prisma.cluster.findMany({
      orderBy: { clusterName: 'asc' },
      take: 500,
    });
    return { data: rows };
  }
}
