# AVBP architecture

AVBP is a modular monolith for banking kiosk orchestration, with an independently runnable AI service. The React kiosk calls the Express API. The API owns tenant-aware application boundaries and connects to online MongoDB via Mongoose using `MONGO`. The AI service uses FastAPI and PyMongo for its own tenant-scoped data access. Redis runs locally through Compose and holds cache and ephemeral state only.

```text
Kiosk Web (React/Vite) -> API (Express/Mongoose) -> MongoDB
                                  |                    |
                                  +-> AI Service ------+
                                      (FastAPI/PyMongo)
Kiosk/API/AI Service -> Redis (cache and ephemeral state)
```

The AI service does not receive direct database credentials from the API and does not access any core banking database. Future banking operations must use separately authorized service APIs. AVBP does not execute or autonomously authorize financial transactions. Vector search remains behind a retrieval interface; no database-specific vector implementation is selected here.

## Tenant isolation

The authenticated API boundary must derive `tenantId` from verified identity and organization membership, never from an untrusted request body. Tenant-owned documents carry `tenantId`; repository methods require tenant context and combine it into every filter/update. Organization records are the tenant roots. Cross-tenant access is denied by default. AI retrieval receives an explicit tenant scope and applies it to every document/chunk query. Administrative cross-tenant access requires a separately reviewed privileged path and audit event.

The initial repository helpers are guardrails, not a completed authentication system. Production authorization, identity, retention, encryption, backup, and key management require institution-specific design and review.

The API requires a signed, expiring tenant context and authenticates its internal AI request with a separate bearer secret. The AI endpoint accepts requests only with that internal secret. Correlation IDs are validated and propagated in headers. The deterministic response is a mock; no external model is called.

## Data collections and indexes

Collections: `organizations`, `branches`, `kiosks`, `ai_personas`, `sessions`, `messages`, `knowledge_documents`, `knowledge_chunks`, `service_requests`, `authentication_events`, `handover_events`, and `audit_logs`.

The explicit API index command creates tenant indexes and collection-specific unique/query indexes in the database selected by `MONGO`. Review the target and index plan before running it. Tenant-owned records are expected to include `tenantId`, timestamps where relevant, and schema validation at the owning service boundary. Index changes must be reviewed and deployed as versioned migrations.

## API boundary

The initial OpenAPI contract is at [`openapi.yaml`](openapi.yaml). Health endpoints are liveness checks and do not disclose connection strings or database state.
