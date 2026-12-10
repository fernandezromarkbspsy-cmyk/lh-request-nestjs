import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { defaultBusinessDates, manilaDayEnd, manilaDayStart } from '../common/manila';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('reporting')
@Controller()
export class ReportingController {
  constructor(private readonly prisma: PrismaService) {}

  /** One endpoint for the dashboard summary; replaces /metrics + /analytics. */
  @Get('requests/summary')
  async summary(
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    const dates = defaultBusinessDates();
    const from = manilaDayStart(dateFrom ?? dates.dateFrom);
    const to = manilaDayEnd(dateTo ?? dates.dateTo);
    const range = { requestTimestamp: { gte: from, lte: to } };

    const [byStatus, byTruckSize, dwell] = await this.prisma.$transaction([
      this.prisma.$queryRaw<Array<{ status: string; total: bigint }>>`
        SELECT status::text AS status, count(*) AS total
        FROM requests
        WHERE request_timestamp BETWEEN ${from} AND ${to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<Array<{ truck_size: string; total: bigint }>>`
        SELECT truck_size::text AS truck_size, count(*) AS total
        FROM requests
        WHERE request_timestamp BETWEEN ${from} AND ${to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<Array<{ average_minutes: number | null }>>`
        SELECT avg(extract(epoch from (coalesce(docked_time, CURRENT_TIMESTAMP) - request_timestamp)) / 60)
          AS average_minutes
        FROM requests
        WHERE request_timestamp BETWEEN ${from} AND ${to}
          AND (docked_time IS NOT NULL OR status NOT IN ('CANCELLED', 'REJECTED', 'DOCKED'))
      `,
    ]);

    return {
      data: {
        metrics: Object.fromEntries(byStatus.map((row) => [row.status, Number(row.total)])),
        truck_sizes: Object.fromEntries(byTruckSize.map((row) => [row.truck_size, Number(row.total)])),
        average_dwell_minutes: dwell[0]?.average_minutes
          ? Number(Number(dwell[0].average_minutes).toFixed(2))
          : null,
        date_from: dateFrom ?? dates.dateFrom,
        date_to: dateTo ?? dates.dateTo,
      },
    };
  }

  @Get('kpi/summary')
  async kpiSummary(
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    return this.summary(dateFrom, dateTo);
  }

  @Get('dispatch/intraday')
  async intraday(
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
  ) {
    const dates = defaultBusinessDates();
    const from = manilaDayStart(dateFrom ?? dates.dateFrom);
    const to = manilaDayEnd(dateTo ?? dates.dateTo);

    // Hour buckets in Asia/Manila, which is UTC+8 all year.
    const rows = await this.prisma.$queryRaw<
      Array<{ hour: number; total: bigint }>
    >`
      SELECT extract(hour FROM (request_timestamp AT TIME ZONE 'Asia/Manila'))::int AS hour,
             count(*) AS total
      FROM requests
      WHERE request_timestamp BETWEEN ${from} AND ${to}
      GROUP BY 1
      ORDER BY 1
    `;

    return {
      data: {
        date_from: dateFrom ?? dates.dateFrom,
        date_to: dateTo ?? dates.dateTo,
        hourly: Array.from({ length: 24 }, (_, hour) => ({
          hour,
          count: Number(rows.find((row) => row.hour === hour)?.total ?? 0),
        })),
      },
    };
  }
}
