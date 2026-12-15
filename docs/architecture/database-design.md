# Database design baseline

Online MongoDB is the primary document store. Node API uses Mongoose; the AI service uses PyMongo. Redis is reserved for local cache and ephemeral state, not the system of record. There is no PostgreSQL or pgvector dependency.

| Collection            | Ownership   | Initial index intent                           |
| --------------------- | ----------- | ---------------------------------------------- |
| organizations         | tenant root | unique slug                                    |
| branches              | tenant      | unique tenant + code                           |
| kiosks                | tenant      | unique tenant + branch + kiosk code            |
| ai_personas           | tenant      | tenant + persona key                           |
| sessions              | tenant      | tenant + created time; tenant + kiosk + status |
| messages              | tenant      | tenant + session + created time                |
| knowledge_documents   | tenant      | tenant + status + update time                  |
| knowledge_chunks      | tenant      | unique tenant + document + chunk number        |
| service_requests      | tenant      | tenant + session + created time                |
| authentication_events | tenant      | tenant + occurrence time                       |
| handover_events       | tenant      | tenant + session + occurrence time             |
| audit_logs            | tenant      | tenant + occurrence time                       |

All tenant-owned collections include a `tenantId` field and a tenant-leading index. Repositories must require trusted tenant context and cannot issue unscoped reads or writes. Unique indexes include the tenant key so separate institutions can use the same local identifiers. TTL/retention policies, sharding, encryption, and audit immutability are intentionally undecided pending workload and regulatory requirements.

Vector search is hidden behind a retrieval interface. This baseline does not commit to MongoDB Atlas Vector Search, an on-prem vector extension, or an external vector engine; backend choice must preserve tenant filtering and private-cloud deployment constraints.
