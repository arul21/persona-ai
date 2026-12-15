# Security baseline

- Keep credentials in an ignored local `.env` or managed secret store; `.env.example` contains placeholders only.
- Derive tenant identity from verified authentication context. Never trust a request-supplied tenant identifier.
- Require tenant-scoped repositories for tenant-owned documents; prohibit direct LLM database credentials.
- Require a signed, expiring tenant context at the API boundary and a separate bearer token for API-to-AI calls. Keep both secrets outside Git and rotate them through the institution-approved secret process.
- The tenant-context signing key is a trust boundary: only the institution-approved identity gateway may mint tenant claims in deployment. The current local signer is scaffolding, not a production identity provider.
- Do not expose database credentials or connection details in health responses or logs.
- Banking operations remain outside AVBP and require authorized external service APIs; AI cannot authorize transactions.
