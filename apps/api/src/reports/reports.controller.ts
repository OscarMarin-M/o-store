import { Controller, Get, Header, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { dayActivityQuerySchema, salesReportQuerySchema, type SalesReportQuery } from '@o-stores/contracts';
import type { z } from 'zod';
import type { Access } from '../auth/auth.types';
import { CurrentAccess, Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { ReportsService } from './reports.service';

/** Inicio (todo el equipo; las ventas solo el dueño) y Reportes (solo el dueño). */
@Controller('stores/:storeId')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('home')
  @Roles('store_owner', 'store_staff')
  home(@Param('storeId', ParseUUIDPipe) storeId: string, @CurrentAccess() access: Access) {
    const isOwner =
      access.isSuperAdmin || access.memberships.some((m) => m.storeId === storeId && m.role === 'store_owner');
    return this.reports.home(storeId, isOwner);
  }

  @Get('reports/sales')
  @Roles('store_owner')
  sales(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(salesReportQuerySchema)) query: SalesReportQuery,
  ) {
    return this.reports.sales(storeId, query.from, query.to);
  }

  @Get('reports/sales.csv')
  @Roles('store_owner')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  salesCsv(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(salesReportQuerySchema)) query: SalesReportQuery,
  ) {
    return this.reports.salesCsv(storeId, query.from, query.to);
  }

  /** Un resumen por día del periodo (ventas por canal, pedidos nuevos, entregados, cancelados). */
  @Get('reports/daily')
  @Roles('store_owner')
  daily(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(salesReportQuerySchema)) query: SalesReportQuery,
  ) {
    return this.reports.daily(storeId, query.from, query.to);
  }

  @Get('reports/daily.csv')
  @Roles('store_owner')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  dailyCsv(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(salesReportQuerySchema)) query: SalesReportQuery,
  ) {
    return this.reports.dailyCsv(storeId, query.from, query.to);
  }

  /** Bitácora: todo lo que pasó un día y por dónde. */
  @Get('reports/activity')
  @Roles('store_owner')
  activity(
    @Param('storeId', ParseUUIDPipe) storeId: string,
    @Query(new ZodBody(dayActivityQuerySchema)) query: z.infer<typeof dayActivityQuerySchema>,
  ) {
    return this.reports.activity(storeId, query.day);
  }
}
