import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { expenseInputSchema, expenseMonthSchema, type ExpenseInput } from '@o-stores/contracts';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ZodBody } from '../common/zod-body.pipe';
import { ExpensesService } from './expenses.service';

/** Gastos del negocio: solo el dueño. */
@Controller('stores/:storeId/expenses')
@Roles('store_owner')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  month(@Param('storeId', ParseUUIDPipe) storeId: string, @Query(new ZodBody(expenseMonthSchema)) query: { month: string }) {
    return this.expenses.month(storeId, query.month);
  }

  @Post()
  @HttpCode(204)
  create(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(expenseInputSchema)) body: ExpenseInput, @CurrentUser() user: AuthUser) {
    return this.expenses.create(storeId, body, user);
  }

  /** Trae los gastos fijos del mes anterior. */
  @Post('copy-monthly')
  @HttpCode(204)
  copyMonthly(@Param('storeId', ParseUUIDPipe) storeId: string, @Body(new ZodBody(expenseMonthSchema)) body: { month: string }, @CurrentUser() user: AuthUser) {
    return this.expenses.copyMonthly(storeId, body.month, user);
  }

  @Put(':expenseId')
  @HttpCode(204)
  update(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('expenseId', ParseUUIDPipe) id: string, @Body(new ZodBody(expenseInputSchema)) body: ExpenseInput) {
    return this.expenses.update(storeId, id, body);
  }

  @Delete(':expenseId')
  @HttpCode(204)
  remove(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('expenseId', ParseUUIDPipe) id: string) {
    return this.expenses.remove(storeId, id);
  }
}
