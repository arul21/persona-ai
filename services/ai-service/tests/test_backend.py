import anyio
import httpx

from app.main import app, unexpected_error_handler
from app.repositories import TenantRepository


def call_api(method, path, **kwargs):
    async def request():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, **kwargs)

    return anyio.run(request)


class MemoryCollection:
    def __init__(self):
        self.rows = [
            {"_id": "a", "tenantId": "tenant-a", "value": 1},
            {"_id": "b", "tenantId": "tenant-b", "value": 2},
        ]
        self.last_filter = None

    def find(self, query):
        self.last_filter = query
        return [row.copy() for row in self.rows if all(row.get(key) == value for key, value in query.items())]

    def update_one(self, query, update):
        self.last_filter = query
        row = next((item for item in self.rows if all(item.get(k) == v for k, v in query.items())), None)
        if row:
            row.update(update["$set"])
        return row

    def delete_one(self, query):
        self.last_filter = query
        row = next((item for item in self.rows if all(item.get(k) == v for k, v in query.items())), None)
        if row:
            self.rows.remove(row)
        return row


def payload(**overrides):
    return {
        "tenantId": "tenant-a",
        "sessionId": "session-a",
        "content": "Halo",
        "idempotencyKey": "request-12345678",
        **overrides,
    }


def test_health_endpoint():
    response = call_api("GET", "/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "ai-service"}


def test_request_validation_is_structured(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "t" * 40)
    response = call_api("POST", "/internal/v1/respond", json=payload(content=""), headers={"Authorization": f"Bearer {'t' * 40}"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert response.headers["x-correlation-id"]


def test_internal_authentication_required(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "t" * 40)
    response = call_api("POST", "/internal/v1/respond", json=payload())
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHORIZED"


def test_deterministic_response_and_correlation_propagation(monkeypatch):
    token = "t" * 40
    monkeypatch.setenv("AI_SERVICE_TOKEN", token)
    response = call_api(
        "POST",
        "/internal/v1/respond",
        json=payload(),
        headers={"Authorization": f"Bearer {token}", "X-Correlation-ID": "corr-python-01"},
    )
    assert response.status_code == 200
    assert "simulasi" in response.json()["reply"].lower()
    assert response.json()["correlationId"] == "corr-python-01"
    assert response.headers["x-correlation-id"] == "corr-python-01"


def test_banking_topics_return_deterministic_demo_content(monkeypatch):
    token = "t" * 40
    monkeypatch.setenv("AI_SERVICE_TOKEN", token)
    response = call_api(
        "POST",
        "/internal/v1/respond",
        json=payload(content="Informasi tabungan"),
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    assert "simulasi" in response.json()["reply"].lower()
    assert "resmi" in response.json()["reply"].lower()


def test_repository_reads_only_own_tenant_and_blocks_cross_tenant_reads():
    collection = MemoryCollection()
    tenant_a = TenantRepository(collection, "tenant-a")
    tenant_b = TenantRepository(collection, "tenant-b")
    assert [row["_id"] for row in tenant_a.find_many()] == ["a"]
    assert [row["_id"] for row in tenant_b.find_many()] == ["b"]
    assert [row["_id"] for row in tenant_a.find_many({"tenantId": "tenant-b"})] == ["a"]
    assert collection.last_filter["tenantId"] == "tenant-a"


def test_cross_tenant_update_and_delete_are_rejected_by_scoped_filter():
    collection = MemoryCollection()
    repository = TenantRepository(collection, "tenant-a")
    assert repository.update_one("b", {"value": 99}) is None
    assert collection.last_filter == {"_id": "b", "tenantId": "tenant-a"}
    assert repository.delete_one("b") is None
    assert collection.last_filter == {"_id": "b", "tenantId": "tenant-a"}
    assert len(collection.rows) == 2


def test_missing_tenant_is_rejected():
    collection = MemoryCollection()
    try:
        TenantRepository(collection, "")
        assert False, "expected tenant validation"
    except ValueError as error:
        assert "tenant_id is required" in str(error)


def test_tenant_id_cannot_be_changed_through_repository():
    repository = TenantRepository(MemoryCollection(), "tenant-a")
    try:
        repository.update_one("a", {"tenantId": "tenant-b"})
        assert False, "expected tenant mutation guard"
    except ValueError as error:
        assert "tenantId cannot be changed" in str(error)


def test_unexpected_error_handler_does_not_expose_exception_details():
    import anyio
    from starlette.requests import Request

    scope = {"type": "http", "method": "GET", "path": "/", "headers": [], "query_string": b"", "server": ("test", 80), "client": ("test", 1), "scheme": "http", "http_version": "1.1", "state": {"correlation_id": "corr-safe-01"}}
    response = anyio.run(unexpected_error_handler, Request(scope), RuntimeError("database-password-should-not-leak"))
    assert response.status_code == 500
    assert "database-password-should-not-leak" not in response.body.decode()
    assert b"INTERNAL_ERROR" in response.body
