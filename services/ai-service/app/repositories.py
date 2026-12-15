from typing import Any

from pymongo.collection import Collection


class TenantRepository:
    """Repository base: all reads and writes are constrained to trusted tenant context."""

    def __init__(self, collection: Collection, tenant_id: str) -> None:
        if not tenant_id:
            raise ValueError("tenant_id is required")
        self._collection = collection
        self._tenant_id = tenant_id

    def find_many(self, filters: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        query = {**(filters or {}), "tenantId": self._tenant_id}
        return list(self._collection.find(query))

    def update_one(self, document_id: Any, updates: dict[str, Any]) -> Any:
        if "tenantId" in updates:
            raise ValueError("tenantId cannot be changed through a tenant repository")
        return self._collection.update_one(
            {"_id": document_id, "tenantId": self._tenant_id}, {"$set": updates}
        )

    def delete_one(self, document_id: Any) -> Any:
        return self._collection.delete_one(
            {"_id": document_id, "tenantId": self._tenant_id}
        )
