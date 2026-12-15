import type { Model, QueryFilter, UpdateQuery } from 'mongoose';

/** Tenant-scoped repository primitives. Callers must obtain tenantId from trusted auth context. */
export class TenantRepository<T> {
  constructor(protected readonly model: Model<T>) {}

  private requireTenant(tenantId: string): void {
    if (!tenantId || tenantId.trim().length === 0)
      throw new Error('tenantId is required');
  }

  findById(tenantId: string, id: string) {
    this.requireTenant(tenantId);
    return this.model.findOne({ _id: id, tenantId } as QueryFilter<T>);
  }

  findMany(tenantId: string, filter: QueryFilter<T> = {}) {
    this.requireTenant(tenantId);
    return this.model.find({ ...filter, tenantId } as QueryFilter<T>);
  }

  updateById(tenantId: string, id: string, update: UpdateQuery<T>) {
    this.requireTenant(tenantId);
    if (JSON.stringify(update).includes('"tenantId"')) {
      throw new Error('tenantId cannot be changed through a tenant repository');
    }
    return this.model.findOneAndUpdate(
      { _id: id, tenantId } as QueryFilter<T>,
      update,
      { new: true },
    );
  }

  deleteById(tenantId: string, id: string) {
    this.requireTenant(tenantId);
    return this.model.findOneAndDelete({ _id: id, tenantId } as QueryFilter<T>);
  }
}
