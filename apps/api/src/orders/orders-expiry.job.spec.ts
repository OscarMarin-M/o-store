import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { TenantDbService } from '../catalog/tenant-db.service';
import { OrdersExpiryJob } from './orders-expiry.job';
import type { OrdersService } from './orders.service';

describe('vencimiento periódico de pedidos', () => {
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  it('sin conexión con la base avisa, no lanza, y la siguiente vuelta funciona', async () => {
    const enabledStores = vi.fn().mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND')).mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    // La primera tienda falla: las demás se revisan igual.
    const expireUnpaid = vi.fn().mockRejectedValueOnce(new Error('sin migrar')).mockResolvedValue(0);
    const job = new OrdersExpiryJob({ expireUnpaid } as unknown as OrdersService, { enabledStores } as unknown as TenantDbService);

    await expect(job.run()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ENOTFOUND'));
    expect(expireUnpaid).not.toHaveBeenCalled();

    await job.run();
    expect(expireUnpaid.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
  });
});
