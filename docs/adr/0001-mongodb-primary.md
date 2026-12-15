# ADR 0001: MongoDB as the primary database

- Status: Accepted
- Decision: MongoDB is the AVBP primary document database. Node.js accesses it through Mongoose; Python AI service through PyMongo. Redis is reserved for cache and ephemeral state.
- Tenant ownership is explicit in stored documents and enforced through tenant-scoped repositories and tenant-leading indexes.
- Vector retrieval stays behind an abstraction until private-cloud/on-prem deployment requirements select a concrete implementation.
- Consequences: schema/index migrations need explicit review; cross-service data contracts must be versioned. No service receives core banking database access.
