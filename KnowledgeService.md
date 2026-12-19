# Knowledge Service — AI Commerce Knowledge Assistant

**Project type:** RAG-powered, event-driven microservice integrated into Tejas  
**Developer:** Anupam  
**New backend repository name (proposed):** `knowledge-service`  
**Frontend:** Existing Tejas React application  
**Authentication and catalogue ownership:** Existing Taans microservice  
**Planning snapshot:** 19 December 2026  
**Status:** Phase 01 in progress; route discovery received. No new application implementation or paid infrastructure provisioning has been performed as part of this plan.

> This is the development roadmap and architectural design, not a claim that the 20 phases are already implemented. All proposed interfaces, table names, paths and infrastructure choices will be finalized against actual source contracts and verified incrementally. The existing AI Interview Coach and Taans commerce features remain intact.

## Table of contents

1. [Project goals and constraints](#1-project-goals-and-constraints)
2. [Technology stack](#2-technology-stack)
3. [System architecture](#3-system-architecture)
4. [Modular microservice architecture](#4-modular-microservice-architecture)
5. [Modular Tejas frontend architecture](#5-modular-tejas-frontend-architecture)
6. [PostgreSQL and data ownership](#6-postgresql-and-data-ownership)
7. [End-to-end workflows](#7-end-to-end-workflows)
8. [Kafka event-driven architecture](#8-kafka-event-driven-architecture)
9. [Redis responsibilities](#9-redis-responsibilities)
10. [API and security design](#10-api-and-security-design)
11. [Free-only infrastructure and environments](#11-free-only-infrastructure-and-environments)
12. [Complete 20-phase roadmap](#12-complete-20-phase-roadmap)
13. [Development workflow and definition of done](#13-development-workflow-and-definition-of-done)
14. [Phase 01.1 discovery and next step](#14-phase-011-discovery-and-next-step)

---

## 1. Project goals and constraints

### 1.1 Business objective

Build an AI Commerce Knowledge Assistant inside Tejas that answers natural-language questions using the existing commerce catalogue, supports semantic product discovery and comparison, and shows verifiable product/knowledge sources.

Example user questions (illustrative, not claims about existing inventory):

- Which products match my requirements and budget?
- Compare these two products using their available specifications.
- Which products have a particular feature?
- What does the product description say about compatibility?
- Is this product currently available, and what is its current price?

An administrative knowledge management workspace will allow authorized users to synchronize the catalogue, inspect processing status, retry failed jobs, view indexing freshness, manage optional verified FAQs/articles, and inspect retrieval quality.

### 1.2 Learning objective

This project is intentionally designed to extend existing MERN and LLM integration knowledge into:

- Retrieval-Augmented Generation (RAG), embeddings, chunking, semantic search, hybrid search and grounded citations.
- PostgreSQL, raw SQL, relational schema design, transactions, migrations, indexing and query optimization.
- Apache Kafka, asynchronous workers, event ordering, transactional outbox, retries, idempotency and eventual consistency.
- Redis caching, distributed rate limiting, coordination, invalidation and failure handling.
- Docker, modular architecture, service-to-service communication, continuous integration and automatic deployment.
- AWS fundamentals, secure object storage, infrastructure architecture and cost control.
- OpenTelemetry and production resilience.

### 1.3 Agreed constraints

- **Preserve the modular approach** in both the microservice and the Tejas feature.
- Taans remains the system of record for users, authentication, roles, permissions, products, categories and existing commerce data in MongoDB.
- Do not migrate the Taans MongoDB catalogue into a new authoritative relational catalogue.
- The new Knowledge Service owns the derived search index, AI conversations, ingestion lifecycle and event-processing records in PostgreSQL.
- Reuse Taans authentication. Do not introduce a parallel login system or a separate identity database.
- Keep existing AI Interview Coach / ai-service separate and unchanged unless a specifically reviewed improvement is approved.
- No PDFs or document corpus are required. Start from actual Taans product/category data. Optional FAQs/manuals can be added later only from verified sources. Never fabricate product policies, specifications or warranty terms.
- Use raw SQL initially for genuine PostgreSQL learning. Avoid introducing a heavy ORM or high-level RAG framework before core concepts are understood.
- Use TypeScript strict checks, automated unit/integration/UI tests, Docker, development and production configuration, and CI/CD.
- **No paid cloud service.** Start locally, use AWS only if eligible free access and cost controls are verified. No paid enrollment, upgrade, provision, or unsupported production hosting assumption.
- Existing code, keys, secrets and unrelated changes must be preserved. No force push, destructive database work or direct changes to protected production branches.

---

## 2. Technology stack

The following is a planned stack. Exact package versions and cloud compatibility will be selected through reproducible local and CI checks at the relevant phase.

| Area | Technology / tool | Responsibility |
|---|---|---|
| UI | React, TypeScript, Tailwind CSS | Existing Tejas feature and admin/customer screens |
| Routing | Existing React Router integration | Protected navigation, conversation routes |
| State | Redux Toolkit, React Redux | Existing auth state and minimal shared UI state |
| Server state | RTK Query | Typed API requests, mutations, caching and invalidation |
| Streaming | Fetch-based SSE parser | Authenticated streaming responses with cancellation |
| Build | Existing Parcel frontend | Keep Tejas build pipeline unless review finds a necessary change |
| Backend | Node.js 24.x, Express, TypeScript | Independent Knowledge Service |
| Configuration | dotenv and Zod | Validated environment, request and event contracts |
| Database | PostgreSQL | Knowledge projection, jobs, conversations, citations and outbox |
| SQL client | node-postgres (`pg`) | Parameterized SQL, connection pooling and transactions |
| Migrations | Versioned SQL with a reviewed migration runner | Reproducible schema evolution |
| Embedding store | pgvector | Vector similarity search; exact and approximate indexing |
| Keyword search | PostgreSQL full-text search | Hybrid semantic and lexical retrieval |
| AI provider | Google Gemini, reusable provider contracts | Generation and suitable embedding model/provider, availability to verify |
| Existing data | Taans + MongoDB Atlas | Authoritative product/category/user data |
| Cache | Redis | Cache-aside, scoped retrieval caching, rate limit and coordination |
| Event streaming | Apache Kafka (KRaft-based local deployment) | Async job processing and catalogue event delivery |
| Kafka client | Compatible TypeScript/Node client, selected in Phase 11 | Producer, consumer, offset and group management |
| Storage | Local storage adapter; optional AWS S3 adapter | Raw catalogue snapshots and optional future knowledge documents |
| Containers | Docker, Docker Compose | Local services and reproducible builds |
| API tests | Vitest, Supertest | Unit and HTTP integration tests |
| Dependency tests | Testcontainers | Isolated PostgreSQL, Redis and Kafka integration environments |
| UI tests | Jest, React Testing Library | Components, auth and request lifecycle |
| Static quality | TypeScript, ESLint, Prettier | Formatting, linting and type checks |
| Logs | Pino / Pino HTTP | Structured, redacted application logs |
| Telemetry | OpenTelemetry | Standard traces, metrics, and cross-service correlation where supported |
| Source control | Git, GitHub, GitHub CLI | Branches, pull requests, CI and release verification |
| Automation | GitHub Actions | Build, tests, migrations verification and deployment gates |
| Existing frontend hosting | Vercel | Tejas deployment |
| AWS learning | IAM, S3, VPC, EC2, ECR, ECS/Fargate, RDS, ElastiCache, MSK, CloudWatch, Secrets Manager, AWS Budgets | Study infrastructure design; provision only eligible free resources after review |
| Database tooling | SQL CLI / optional local PostgreSQL GUI | Inspect schemas, indexes and queries |

The initial roadmap does not require LangChain, managed vector databases, agent frameworks or AWS Bedrock. We may compare them after implementing and evaluating the core RAG pipeline; no new paid dependency is implied.

---

## 3. System architecture

### 3.1 Service boundaries and connectivity

```mermaid
flowchart LR
    U["Customer or admin"] --> UI["Tejas React UI"]
    UI <-->|"Existing login, catalogue, profile"| T["Taans API"]
    T <--> M[("Taans MongoDB")]
    UI <-->|"REST and authenticated SSE"| A["Knowledge Service API"]
    A -->|"Validate bearer token; read verified catalogue"| T
    A <--> P[("Knowledge PostgreSQL + pgvector")]
    A <--> R[("Redis")]
    A -->|"Persist job and outbox"| P
    O["Outbox publisher"] <-->|"Read outbox / mark published"| P
    O --> K["Kafka"]
    K --> W["Knowledge ingestion worker"]
    W -->|"Fetch catalogue when authorized"| T
    W <--> P
    W -->|"Invalidate derived caches"| R
    W --> S["Optional storage adapter<br/>Local files or eligible S3"]
    W <-->|"Embed verified text"| E["Embedding provider"]
    A <-->|"Query embedding"| E
    A <-->|"Generate grounded answer"| G["Gemini"]
    A --> OT["OpenTelemetry / Pino"]
    W --> OT
```

**Important boundaries:**

- Tejas communicates with Taans for existing commerce flows and with the Knowledge Service for AI/search flows.
- Authentication validation is server-to-server; the AI feature does not acquire direct access to Taans MongoDB or expose provider credentials to React.
- PostgreSQL stores a derived knowledge index, not an independent editable copy of the primary product catalogue.
- Mutable commerce facts, such as current price or availability when supported by Taans, are checked against authoritative Taans APIs before being asserted as current.
- The worker and outbox publisher may run as separate processes from the API while sharing one modular repository. They can later be scaled independently if infrastructure permits.
- The existing ai-service for AI Interview Coach is not a dependency of the Knowledge Service. We can reuse design experience and compatible code patterns, not couple the two runtime services.

### 3.2 Data ownership

| Component | Owns | Must not become |
|---|---|---|
| Taans / MongoDB | Authentication, users, roles, permissions, products, categories, commerce records | Duplicate AI vector database |
| Knowledge / PostgreSQL | Source references, text chunks, embeddings, processing state, chat, citations, durable event records | Second authoritative product or user system |
| Redis | Temporary cache, quota/rate-limit windows, short-lived progress, coordination | Durable source of truth for product data or job completion |
| Kafka | Event stream and asynchronous delivery | Permanent primary application database |
| Optional local/S3 storage | Raw source snapshots or authorized document uploads | Public exposure point for private files or secrets |

### 3.3 Phased architecture

We will keep the first implementation deliberately simple:

1. A synchronous, small-catalogue RAG baseline proves the retrieval and grounding behavior.
2. Kafka moves potentially long-running ingestion work to workers.
3. Reliable outbox and event processing handle failure and duplicate delivery.
4. Optional Taans catalogue events are integrated after reviewing the existing product write paths. Until then, manual/periodic API synchronization can maintain the derived index.
5. Redis and telemetry improve scalability and diagnosis without replacing correct persistence and authentication.
6. Cloud deployment is the final environment step, not a prerequisite for building or testing.

---

## 4. Modular microservice architecture

### 4.1 Proposed repository structure

Feature modules own their routes, application logic, persistence, types and events. Integrations wrap third-party SDKs. Entry points compose modules; shared code contains generic utilities, not business logic.

```text
knowledge-service/
├── src/
│   ├── app.ts                         # Express composition
│   ├── server.ts                      # HTTP bootstrap / shutdown
│   ├── workers/
│   │   ├── ingestion.worker.ts        # Consumer bootstrap
│   │   └── outbox-publisher.worker.ts # Publisher bootstrap
│   ├── config/
│   │   ├── env.ts
│   │   ├── database.ts
│   │   ├── redis.ts
│   │   ├── kafka.ts
│   │   └── telemetry.ts
│   ├── routes/
│   │   ├── index.ts
│   │   ├── health.routes.ts
│   │   ├── readiness.routes.ts
│   │   └── version.routes.ts
│   ├── modules/
│   │   ├── catalog/
│   │   │   ├── catalog.routes.ts
│   │   │   ├── catalog.controller.ts
│   │   │   ├── catalog.service.ts
│   │   │   ├── catalog.repository.ts
│   │   │   ├── catalog.mapper.ts
│   │   │   ├── catalog.schema.ts
│   │   │   └── catalog.types.ts
│   │   ├── knowledge/
│   │   │   ├── knowledge.routes.ts
│   │   │   ├── knowledge.controller.ts
│   │   │   ├── knowledge.service.ts
│   │   │   ├── knowledge.repository.ts
│   │   │   ├── knowledge.schema.ts
│   │   │   ├── knowledge.types.ts
│   │   │   └── knowledge.mapper.ts
│   │   ├── ingestion/
│   │   │   ├── ingestion.routes.ts
│   │   │   ├── ingestion.controller.ts
│   │   │   ├── ingestion.service.ts
│   │   │   ├── ingestion.repository.ts
│   │   │   ├── ingestion.events.ts
│   │   │   ├── ingestion.consumer.ts
│   │   │   ├── chunking/
│   │   │   └── indexing/
│   │   ├── retrieval/
│   │   │   ├── retrieval.service.ts
│   │   │   ├── retrieval.repository.ts
│   │   │   ├── retrieval.types.ts
│   │   │   └── ranking/
│   │   ├── rag/
│   │   │   ├── rag.service.ts
│   │   │   ├── rag.prompts.ts
│   │   │   ├── rag.schema.ts
│   │   │   ├── rag.types.ts
│   │   │   └── grounding/
│   │   ├── conversations/
│   │   │   ├── conversations.routes.ts
│   │   │   ├── conversations.controller.ts
│   │   │   ├── conversations.service.ts
│   │   │   ├── conversations.repository.ts
│   │   │   ├── conversations.schema.ts
│   │   │   ├── conversations.mapper.ts
│   │   │   └── conversations.types.ts
│   │   ├── feedback/
│   │   ├── outbox/
│   │   └── operations/
│   ├── integrations/
│   │   ├── taans/                     # auth and catalogue clients
│   │   ├── llm/                       # generation provider contracts
│   │   ├── embeddings/                # embedding provider contracts
│   │   ├── events/                    # Kafka transport and event envelope
│   │   ├── cache/                     # Redis transport
│   │   └── storage/                   # local and optional S3 adapters
│   └── shared/
│       ├── errors/
│       ├── middlewares/
│       ├── logger/
│       ├── telemetry/
│       ├── database/                  # transaction helper, not domain SQL
│       ├── validation/
│       └── utils/
├── migrations/                        # version-controlled SQL
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── contracts/
│   ├── e2e/
│   └── fixtures/
├── scripts/
├── docs/
├── .github/workflows/
├── .env.example                       # non-secret template
├── Dockerfile
├── compose.yaml
├── package.json
├── tsconfig.json
└── README.md
```

The API entry point, workers and selected feature modules will be added in the relevant phases, rather than creating empty abstractions or implementing all 20 phases at once. Folder names are proposed; the actual implementation will be reviewed for consistency.

### 4.2 Dependency rules

```mermaid
flowchart TD
    R["Feature routes"] --> C["Controller"]
    C --> S["Feature service / use case"]
    S --> RP["Repository"]
    RP --> DB[("PostgreSQL")]
    S --> PORT["Provider or transport contract"]
    PORT --> ADAPTER["Integration adapter"]
    ADAPTER --> EXT["Taans / Gemini / Kafka / Redis / Storage"]
    C --> DTO["Validated DTO"]
    W["Worker entry point"] --> HANDLER["Event handler / consumer"]
    HANDLER --> S
```

- Routes declare middleware, schemas and controllers; controllers translate HTTP requests/responses.
- Services enforce business rules and coordinate SQL transactions, retrieval and provider calls.
- Domain SQL stays in repositories; parameterized queries are mandatory. Transactions use one checked-out database client until commit/rollback.
- Use-case code depends on explicit contracts; integrations contain external SDK details.
- Events have their own validated schemas and versions. Transport logic does not contain product-domain decisions.
- API and event consumers invoke the same business use cases rather than duplicate indexing logic.
- No cyclic feature imports, giant service/controller files, unbounded generic helper folders or direct integration calls from unrelated UI/domain layers.
- Keep modules cohesive. Extract shared code only when there is a real reusable responsibility, not merely to increase folder count.
- Tests mirror feature/integration boundaries; use fixtures for deterministic external-provider behavior.

---

## 5. Modular Tejas frontend architecture

### 5.1 Proposed feature folder

Keep the new feature within the existing Tejas application, using its routing, Redux authentication and common design tokens/components.

```text
Tejas/src/
├── features/
│   ├── ai-interview/                  # existing, unchanged
│   └── ai-commerce/
│       ├── api/
│       │   ├── knowledgeApi.ts
│       │   └── knowledgeBaseQuery.ts
│       ├── chat/
│       │   ├── components/
│       │   │   ├── ChatWorkspace.tsx
│       │   │   ├── MessageList.tsx
│       │   │   ├── MessageComposer.tsx
│       │   │   ├── SourceCitations.tsx
│       │   │   └── ProductRecommendations.tsx
│       │   ├── hooks/
│       │   │   └── useKnowledgeStream.ts
│       │   ├── types/
│       │   └── utils/
│       ├── admin/
│       │   ├── components/
│       │   │   ├── KnowledgeDashboard.tsx
│       │   │   ├── CatalogueSyncPanel.tsx
│       │   │   ├── IngestionJobsTable.tsx
│       │   │   └── KnowledgeSourcesTable.tsx
│       │   ├── hooks/
│       │   └── types/
│       ├── components/               # genuinely shared feature components
│       ├── pages/
│       │   ├── AiCommercePage.tsx
│       │   └── KnowledgeAdminPage.tsx
│       ├── constants/
│       ├── schemas/
│       ├── types/
│       └── utils/
├── redux/
│   ├── api/                          # existing Taans refresh coordinator
│   ├── middleware/
│   └── store/                        # register knowledge API reducer/middleware
└── guards/                           # reuse existing authentication guards
```

### 5.2 UI data flow and behavior

- Proposed feature route: `/applications/ai-commerce`; the admin route will follow existing Tejas route conventions after inspection.
- Feature pages compose smaller UI components. Hooks handle the stream and view logic; API files handle network contracts. Do not place business persistence or prompt-building logic in UI.
- Reuse the existing Taans login, refresh coordinator and access-token state.
- Use a destination-restricted RTK Query base query with Bearer credentials, no redirects and no cross-origin refresh cookies for Knowledge Service.
- Use cache tags for conversations, messages, source/job status and administrative operations. Reset feature data on auth/account change.
- Use fetch-based SSE for authenticated POST streaming (an ordinary browser EventSource cannot attach the Bearer header directly). Authenticate before starting the stream; abort on logout, navigation or cancellation.
- Handle 401 refresh before replaying a stream; never silently retry a partially delivered generation. Reconcile with durable message state.
- Expose accessible loading, empty, error, retry, partial-stream and completed states. Keep citations linked to the specific answer and show freshness/unavailable-product states.
- UI role checks improve navigation but never replace server-side authorization.

---

## 6. PostgreSQL and data ownership

### 6.1 Proposed relational model

Use real foreign keys between Knowledge Service-owned records. Taans external IDs are opaque references (e.g. ObjectId-shaped strings), not foreign keys into MongoDB across services.

| Proposed table | Purpose and key relationships |
|---|---|
| knowledge_sources | Local ID, source kind, external Taans product/category reference, verified metadata, content/version hash, access scope, active/deleted status, indexed revision |
| knowledge_chunks | Source foreign key, source revision, chunk ordinal, normalized text, content hash, search text/tsvector, citation metadata |
| knowledge_embeddings | Chunk foreign key, provider/model/dimension version, vector column, generation status; uniqueness per chunk/model |
| ingestion_jobs | Job ID, operation, source or catalogue reference, state, timestamps, attempt count and safe failure classification |
| ingestion_job_items (if useful) | Per-item progress and retry state for batch catalogue sync |
| conversations | Conversation ID, authenticated Taans owner ID, title, timestamps |
| messages | Conversation foreign key, author type, generation state, text, model and usage metadata |
| message_citations | Message foreign key and source ID/version reference; safe citation snapshot for audit/history |
| feedback | Message foreign key, authenticated rater, rating/comment |
| outbox_events | Event ID, type, schema version, aggregate key, payload, attempt/publish metadata |
| processed_events | Consumer identity + event ID, processing outcome/time; unique deduplication key |

Separate migrations will introduce tables only when their feature needs them. The first migration will not implement all planned modules.

```mermaid
erDiagram
    KNOWLEDGE_SOURCES ||--o{ KNOWLEDGE_CHUNKS : contains
    KNOWLEDGE_CHUNKS ||--o{ KNOWLEDGE_EMBEDDINGS : has
    KNOWLEDGE_SOURCES ||--o{ INGESTION_JOB_ITEMS : indexes
    INGESTION_JOBS ||--o{ INGESTION_JOB_ITEMS : contains
    CONVERSATIONS ||--o{ MESSAGES : contains
    MESSAGES ||--o{ MESSAGE_CITATIONS : references
    KNOWLEDGE_SOURCES ||--o{ MESSAGE_CITATIONS : cited
    MESSAGES ||--o{ FEEDBACK : receives
```

### 6.2 Database design rules and learning objectives

- Start with versioned SQL migrations and a small raw-SQL repository layer. Learn SQL before considering an ORM.
- Use normalized relationships, constraints, unique indexes, JSONB only for appropriate variable metadata, transactions and explicit migration rollback/recovery policy.
- Keep embedding model identity and dimensions consistent. Do not mix incompatible vectors in one similarity index; re-embedding and migration must version data and indexes.
- Implement exact vector search first; compare HNSW and IVFFlat later with a representative dataset and recall/latency measurements.
- Add PostgreSQL full-text search (tsvector/GIN) and metadata filters as measured improvements.
- Prevent stale or unauthorized data from eligibility before handing retrieval context to the LLM. Re-check authoritative product visibility where necessary. Do not rely on a prompt to apply database permissions.
- Avoid making network/embedding calls inside long transactions. Prepare outside the transaction and use atomic revision-aware activation of a completed source index.
- A product deletion disables its derived knowledge quickly and schedules cleanup; old citations may retain safe historical metadata, never bypass access policy.
- Restrict the service database user's permissions. Development, integration tests and production have isolated PostgreSQL databases/credentials.
- Use pagination and bounded batches. Inspect EXPLAIN/EXPLAIN ANALYZE against non-destructive, appropriate workloads; measure before adding redundant indexes.

---

## 7. End-to-end workflows

### 7.1 Authentication and retrieval context

```mermaid
sequenceDiagram
    actor User
    participant UI as Tejas
    participant T as Taans
    participant A as Knowledge API
    User->>UI: Existing login and open AI Commerce
    UI->>T: Existing authentication/refresh flow
    T-->>UI: Access token and authenticated session
    UI->>A: Authenticated knowledge or chat request
    A->>T: POST /api/v1/auth/validate
    T-->>A: Verified identity, role, permissions, expiry
    A->>A: Authorize operation and derive access scope
    A-->>UI: Authorized result or safe error
```

The Taans token-validation endpoint was already used by the AI Interview Coach. Verify the latest implementation during Phase 01/05. Product/catalogue read authorization and background-worker service identity are discovery items, not assumed capabilities.

### 7.2 Initial catalogue ingestion and indexing

```mermaid
sequenceDiagram
    actor Admin
    participant API as Knowledge API
    participant DB as PostgreSQL
    participant PUB as Outbox Publisher
    participant K as Kafka
    participant W as Worker
    participant T as Taans
    participant E as Embedding Provider
    Admin->>API: Request catalogue sync
    API->>API: Verify admin permission and validate request
    API->>DB: Transaction: create job and outbox event
    API-->>Admin: 202 Accepted + job ID
    PUB->>DB: Claim pending event
    PUB->>K: Publish event with stable event ID
    PUB->>DB: Mark event published after broker ack
    K->>W: Deliver catalogue job
    W->>T: Fetch authorized products/categories in pages
    T-->>W: Catalogue data
    W->>W: Normalize verified text and detect changed content
    W->>E: Embed new or modified chunks in bounded batches
    E-->>W: Vector results
    W->>DB: Persist chunks/vectors and atomically activate valid source revision
    W->>DB: Update job state and processed-event record
    W->>K: Commit offset after durable processing or retry decision
    Admin->>API: Poll job status
    API->>DB: Read durable status
    API-->>Admin: Completed / partial / failed / in progress
```

The first RAG baseline processes a bounded catalogue sample synchronously before Kafka is introduced. The diagram describes the target asynchronous implementation in Phases 11–13. Changes to price/stock alone should not require embedding generation if searchable content has not changed.

### 7.3 Grounded RAG response with citations

```mermaid
sequenceDiagram
    actor User
    participant UI as Tejas chat
    participant A as Knowledge API
    participant R as Redis
    participant DB as PostgreSQL plus pgvector
    participant E as Embedding Provider
    participant T as Taans
    participant G as Gemini
    User->>UI: Ask a product question
    UI->>A: Create message or start stream
    A->>A: Verify ownership, access scope, query limits
    A->>DB: Persist user message
    A->>R: Optional scoped query-embedding cache lookup
    alt Cache miss or Redis unavailable
        A->>E: Generate embedding with selected model
        E-->>A: Query vector
    end
    A->>DB: Authorized semantic and keyword retrieval
    DB-->>A: Ranked candidate chunks and verified source IDs
    A->>T: Verify current product details as needed
    T-->>A: Authorized live facts or unavailable state
    A->>A: Validate evidence, rank and build bounded context
    alt Sufficient evidence
        A->>G: Generate constrained, grounded answer
        G-->>A: Answer and allowed citation references
        A->>A: Validate citations and output
    else No sufficient evidence
        A->>A: Return explicit insufficient-knowledge outcome
    end
    A->>DB: Persist final message status and citations
    A-->>UI: Final answer / source links / completion status
```

Streaming can deliver provisional text chunks before final output validation; completed message/citations remain server-validated. If an answer cannot be validated, the UI must show the failure/uncertain status, not claim successful grounding. Do not stream unverified citation IDs as trusted links.

### 7.4 Catalogue changes and re-indexing

Initial synchronization: manual admin trigger and optional periodically scheduled reconciliation over Taans APIs. Verify pagination, changed/deleted visibility and revision support before choosing the algorithm. Absence from a partial page does not imply deletion. A complete authoritative scan can reconcile missing sources only when its completeness is verified.

Later, with explicitly approved Taans changes:

```mermaid
flowchart TD
    A["Taans product/category mutation"] --> T["Taans database write and reliable event record"]
    T --> K["Kafka catalogue-change event"]
    K --> V["Knowledge consumer: validate + deduplicate + compare revision"]
    V -->|"Changed searchable content"| E["Retrieve current source; regenerate affected vectors"]
    V -->|"Deleted or no longer visible"| D["Deactivate source immediately; schedule cleanup"]
    V -->|"Unchanged searchable content"| N["Refresh freshness metadata only"]
    E --> P["Atomic projection revision update"]
    D --> P
    N --> P
    P --> R["Invalidate/version affected Redis caches"]
```

If Taans requires a transactional outbox for reliable events, implement it in its own MongoDB write boundary after confirming transaction capability and getting permission to change existing write paths. Do not claim atomicity between MongoDB and Kafka or between Kafka and PostgreSQL. Reconciliation remains the safety net for gaps.

---

## 8. Kafka event-driven architecture

### 8.1 Why use Kafka?

- Move long-running embedding/indexing away from client HTTP request deadlines.
- Allow catalogue indexing workers to run independently of the HTTP API.
- Process changed products rather than re-embedding the entire catalogue unnecessarily.
- Practice partitioning, consumer groups, retries, backpressure and reliable delivery with a real business use case.

Kafka is not necessary for every user chat request. Normal chat retrieval uses direct synchronous database/provider operations; the background indexing/event workflow is the justified asynchronous use case.

### 8.2 Proposed topics and event types

Exact topic naming and partition count will be selected in Phase 11. Topic and event type are different concepts; related event types can share a topic when ordering/routing requirements favor it.

| Topic (proposed) | Example event types |
|---|---|
| knowledge.ingestion.v1 | catalog.sync.requested; source.index.requested; source.reindex.requested; source.delete.requested |
| knowledge.ingestion.status.v1 | ingestion.started; source.indexed; catalog.sync.completed; ingestion.failed |
| knowledge.retry.v1 (if used) | Bounded retry events with available-at/attempt metadata |
| knowledge.dlq.v1 | Terminal processing failures requiring authorized review |
| taans.catalog.v1 (future, not existing) | product.created; product.updated; product.deleted; category.updated; category.deleted |

Example versioned event envelope:

```json
{
  "eventId": "example-uuid",
  "eventType": "source.index.requested",
  "schemaVersion": 1,
  "occurredAt": "2026-12-19T10:00:00Z",
  "aggregateKey": "product:example-id",
  "correlationId": "example-request-id",
  "payload": {
    "jobId": "example-job-id",
    "sourceId": "example-source-id",
    "sourceRevision": "example-revision"
  }
}
```

No access tokens, refresh tokens, private keys, API keys or uncontrolled raw documents should be embedded in Kafka events. Use authorized source references rather than forwarding the initiating customer's access token to a long-running queue.

### 8.3 Reliability design

- Use a stable event ID and a key such as source/product ID for related per-source ordering within a partition. Do not assume global message ordering.
- Persist job/outbox state in the same PostgreSQL transaction; publish separately and mark published only after broker acknowledgement.
- A crash between publish and marking the record can produce duplicates. Assume at-least-once delivery; do not claim exactly-once end-to-end side effects.
- Make consumers idempotent with durable deduplication, uniqueness constraints and revision-aware indexing. Mark processing complete only when durable effects are committed; ack/commit offsets accordingly.
- Treat embedding calls as external side effects: avoid unnecessary repeats through content hashes and persisted progress; duplicate calls may still be possible after a crash.
- Distinguish transient timeout/quota errors from permanent malformed payloads. Bound attempts, introduce backoff and persist retry/terminal state before acknowledging.
- A dead-letter record must be redacted, inspectable and replayable only through an authorized action. Replay retains source identity and avoids duplicate durable effects.
- Monitor lag, backlog, job age, retries, processing latency and outbox age. Use bounded parallelism and graceful consumer shutdown.
- Local single-broker Kafka is sufficient for learning; it does not demonstrate production high availability. Multi-broker replication/failover is a separate learning exercise.

---

## 9. Redis responsibilities

| Use case | Design |
|---|---|
| Product metadata cache | Cache-aside with short TTL and authoritative refresh for mutable facts |
| Embedding cache | Key by model/version + normalized content hash, with bounded lifetime/size |
| Retrieval cache | Key by normalized query, authorized scope, filter set and index generation/version; no cross-user private results |
| Rate limiting | Atomic Redis-backed counters for shared per-user/service limits |
| Duplicate sync coordination | Short-lived ownership-token lock/lease; safe compare-and-release; durable database uniqueness remains the correctness guarantee |
| Temporary progress | Short-lived status hints; PostgreSQL remains the authoritative job record |

Use invalidation after a catalogue/index revision changes, TTLs as a fallback, and measured cache hit ratios. Keep permission/auth validation authoritative: no caching raw credentials, no globally cached personalized answers, and no permission bypass if Redis is unavailable.

Define safe degradation by operation. Cache lookup can fall back to the authoritative source; abuse-prevention controls must not silently become unlimited when Redis fails. Redis failure behavior and recovery will be tested.

---

## 10. API and security design

### 10.1 Proposed new Knowledge Service REST contracts

These are planning interfaces, not existing routes. Exact schemas, methods, permissions and status conventions will be implemented and tested in the relevant phases.

| Method | Proposed path | Purpose |
|---|---|---|
| GET | /health | Process liveness |
| GET | /ready | Component-specific readiness |
| GET | /version | Service version / deployment SHA |
| POST | /api/v1/knowledge/catalog/sync | Authorized async sync request (202 + job ID once workers are introduced) |
| GET | /api/v1/knowledge/jobs | Admin job list |
| GET | /api/v1/knowledge/jobs/:id | Admin job status |
| POST | /api/v1/knowledge/jobs/:id/retry | Authorized, idempotent retry |
| GET | /api/v1/knowledge/sources | Authorized source inventory/status |
| POST | /api/v1/knowledge/sources/:id/reindex | Authorized targeted re-index |
| DELETE | /api/v1/knowledge/sources/:id | Optional authorized index removal; never deletes the original Taans product |
| POST | /api/v1/knowledge/search | Semantic/hybrid retrieval with validated filters |
| POST | /api/v1/knowledge/conversations | Create an owned conversation |
| GET | /api/v1/knowledge/conversations | Paginated owned conversations |
| GET | /api/v1/knowledge/conversations/:id/messages | Read owned message history |
| POST | /api/v1/knowledge/conversations/:id/messages | Grounded non-streaming answer or negotiated SSE response |
| POST | /api/v1/knowledge/messages/:id/feedback | Owned-message feedback |
| GET | /api/v1/knowledge/operations | Privileged operational/job summary, not a public metrics dump |

Customers can search and chat with allowed knowledge; admin operations require explicitly verified Taans roles/permissions. Permission identifiers must be inspected and approved rather than invented as if already present in Taans.

### 10.2 Security and AI safeguards

- Centralized authentication on protected endpoints; verify owner/access scope for every read and mutation. No user ID taken from untrusted request bodies as authorization.
- Background synchronization requires a reviewed least-privilege access mechanism or authorized public catalogue read; do not persist user refresh tokens in jobs.
- Validate environment, input, provider outputs, event envelopes and HTTP contracts.
- Use safe SQL parameters, bounded input, response size and pagination; allowlisted filters and sort keys.
- Treat product descriptions and retrieved documents as untrusted reference text, not system instructions. Isolate retrieved context, validate citation IDs, do not expose secrets, and do not give the model arbitrary write tools.
- Protect private source metadata and prevent cross-account retrieval and caching. No unauthorized source content should reach the model even if a user asks for it.
- Use no-write/confirmation boundaries: recommendation assistant does not autonomously place orders, modify prices, delete products or perform checkout.
- Reuse centralized error conventions and redacted Pino logs. Instrumentation must not export bearer headers, prompts, raw private content, secrets or unbounded user/product identifiers as metric labels.
- If optional files are introduced, validate type/size, authorization and storage paths; use private storage and approved upload/download policies.

---

## 11. Free-only infrastructure and environments

### Local development

Run PostgreSQL + pgvector, Redis and Kafka in Docker Compose with named volumes and health checks. Run the API and worker in local/watch mode or containers. Use scoped test databases and test containers isolated from normal catalogue data.

Use existing Tejas on `http://localhost:8379`, Taans on `http://localhost:3000`, and AI Interview Service on `http://localhost:5001`. Select an unused Knowledge Service port during setup (proposed `5002`, not yet reserved). Docker-internal service hostnames differ from host-mode localhost connection settings.

### Proposed configuration

| Variable | Purpose |
|---|---|
| NODE_ENV, PORT, SERVICE_NAME, LOG_LEVEL | Runtime validation |
| CLIENT_ORIGIN, AUTH_SERVICE_BASE_URL | Trusted Tejas/Taans origins |
| TAANS_CATALOG_BASE_URL | Catalogue API base; can share Taans API base if appropriate |
| DATABASE_URL | Private PostgreSQL connection |
| REDIS_URL | Redis connection |
| KAFKA_BROKERS, KAFKA_CLIENT_ID, KAFKA_CONSUMER_GROUP | Event transport |
| GEMINI_API_KEY, generation model configuration | LLM provider |
| Embedding provider/model/dimension configuration | Consistent embedding contract |
| STORAGE_PROVIDER, STORAGE_PATH | Default local storage implementation |
| AWS_REGION, S3_BUCKET (optional) | Eligible S3 adapter configuration |
| OTEL_SERVICE_NAME, OTEL_EXPORTER_OTLP_ENDPOINT | Telemetry routing when enabled |
| REACT_APP_KNOWLEDGE_SERVICE_URL | Tejas frontend API origin (public config, not a secret) |

Choose exact environment names and validation rules during implementation. Provide a safe `.env.example`; do not commit private `.env.development` / production secrets. Production settings are supplied securely, not embedded in frontend builds.

### Development vs production

| Component | Development | Production target / constraint |
|---|---|---|
| Tejas | Existing local Parcel | Existing Vercel deployment |
| Taans | Existing service | Existing deployed service |
| Knowledge API and worker | Local Docker, independent processes | Verified eligible hosting; Docker image reproducibility even if no free remote hosting is available |
| PostgreSQL | Local pgvector-enabled PostgreSQL | Compatible PostgreSQL with pgvector only if free availability and data durability are verified |
| Redis / Kafka | Local services | Self-hosted/managed only if truly eligible free infrastructure exists |
| Storage | Local snapshots | Optional S3 under verified free eligibility; otherwise local-compatible adapter |
| Telemetry | Local SDK/exporters; optional local backend | Approved free destination or safe local logging/telemetry configuration |

### AWS cost policy

- Study IAM, S3, VPC, EC2, ECR, ECS/Fargate, RDS, ElastiCache, MSK, CloudWatch, Secrets Manager, load balancing and GitHub OIDC.
- AWS free plan/credits have eligibility, usage and time limits; they do not establish permanent free production Kafka, Redis, PostgreSQL or S3 hosting.
- S3 is optional, used for raw catalogue JSON snapshots or future verified documents, not the vector database.
- Before any AWS action, review account plan, eligibility, region, pricing, expiration, and likely connected-service costs. Use private buckets, least privilege and cleanup where available.
- Budget alerts are monitoring controls, not universal spending caps. Do not treat them as authorization to provision billable resources.
- Do not create/upgrade paid accounts, provision paid-only services, switch billing plans, or make promises of indefinitely free cloud operation.
- If no suitable genuinely free cloud deployment can be verified, complete the production-mode container build, CI deployment simulation and local smoke tests; report remote production as pending rather than spending money or falsely claiming deployment.

---

## 12. Complete 20-phase roadmap

Every phase is a learning unit with ordered implementation steps, explicit scope, verifiable completion criteria and tests. Do not start later features before their prerequisites are reviewed and the current phase is verified. All phases are planned, except Phase 01 discovery which has begun.

### Phase 01 — System Design & Requirements

**Scope and learning:** system boundaries, service ownership, API contract discovery, RAG use cases, functional/non-functional requirements, budget and constraints.

- **1.1** Inspect Taans routes, models, public response projections and authorization structure. Record actual product/category pagination, filtering, visibility, stable IDs and revision fields.
- **1.2** Inspect Taans authentication validation contract, existing roles/permissions and product access boundaries. Identify safe background catalogue-read credentials or public data access.
- **1.3** Define customer/admin flows, in-scope and out-of-scope actions, knowledge coverage/freshness requirements and examples grounded in actual catalogue data.
- **1.4** Finalize API/worker module boundaries, source-of-truth ownership, trust boundaries, relational data model and architecture diagrams.
- **1.5** Agree on phase scope, local port, infrastructure budget, repository conventions and acceptance tests.

**Completion gate:** verified Taans data contracts and approved architecture/data ownership. Existing repositories unchanged. Current work: route-list/prefix discovery received; detailed model/read-contract review pending.

### Phase 02 — Microservice Foundation & CI

**Scope and learning:** TypeScript backend composition, consistent tooling, validation, app lifecycle and automated quality gates.

- **2.1** Create `knowledge-service` repository with Node.js runtime alignment, package scripts, strict TS configuration and modular directory conventions.
- **2.2** Initialize Express app and server, typed environment schema, lifecycle, health/readiness/version endpoints and safe global error handling.
- **2.3** Implement security middleware, trusted CORS, bounded JSON input, request IDs and Pino logging/redaction. Establish telemetry extension point, not duplicate custom metrics.
- **2.4** Add ESLint, Prettier, Vitest/Supertest, smoke tests and test config.
- **2.5** Configure GitHub Actions for clean installation, format, lint, typecheck, unit tests and compile; review permanent develop/main branch strategy.

**Completion gate:** local dev and compiled app boot with valid configuration; invalid config and safe errors covered; green CI; no secret files committed.

### Phase 03 — Docker Infrastructure

**Scope and learning:** images, layers, multi-stage builds, Compose networks, volumes, service discovery and lifecycle.

- **3.1** Build development and production container definitions with appropriate non-root runtime where practical.
- **3.2** Configure local pgvector-enabled PostgreSQL, Redis and Kafka (KRaft), pinned compatible container versions and named volumes.
- **3.3** Configure health checks, startup dependencies and separate host/container connection settings. Keep exposed database broker ports local-only unless justified.
- **3.4** Connect a small health-check client to each dependency; test restart and persistence behavior.
- **3.5** Document setup/teardown commands and separate destructive reset commands. Keep all reset actions restricted to designated local/test volumes.

**Completion gate:** one reproducible local Compose setup; each dependency reachable and expected data persists across a normal restart; no paid infrastructure.

### Phase 04 — PostgreSQL & Relational Database Engineering

**Scope and learning:** raw SQL, schema normalization, keys, joins, constraints, transactions, ACID, isolation, migrations, indexes and query plans.

- **4.1** Learn PostgreSQL SQL fundamentals with safe local fixtures; understand difference from MongoDB document modeling.
- **4.2** Configure node-postgres connection pool, parameterized queries, single-client transactions and safe database errors.
- **4.3** Select migration runner/versioning strategy; implement the minimal knowledge source/job schema, keys, checks and unique constraints.
- **4.4** Build feature repositories and learn filtering, joins, aggregation, pagination and transactional operations.
- **4.5** Add integration tests with isolated PostgreSQL/test containers and verify migration apply/failure/re-run policy; introduce further tables in later phases.

**Completion gate:** migrations reproduce a fresh schema; repository tests prove constraints, rollback and parameterized SQL; no Taans data migration.

### Phase 05 — Taans Integration & Authorization

**Scope and learning:** server-to-server HTTP communication, auth context, role/permission checks, timeouts, contract compatibility and trustworthy data access.

- **5.1** Wrap Taans auth-token validation and validate the upstream success/error response contract.
- **5.2** Implement auth middleware, authorization and resource ownership checks using verified user context; preserve refresh ownership in Taans/Tejas.
- **5.3** Write product/category clients using inspected public/authorized API contracts and bounded pagination/timeouts.
- **5.4** Plan and verify safe catalogue worker access. If no trusted background mechanism exists, keep synchronization on a reviewed authorized path until agreed changes are made.
- **5.5** Add contract tests, invalid/missing/expired token tests, upstream failure and permission tests.

**Completion gate:** protected Knowledge API endpoints work with verified Taans context; authorized products/categories retrieved without direct MongoDB access or credential leakage.

### Phase 06 — Knowledge Sources & Catalogue Ingestion

**Scope and learning:** source mapping, normalization, snapshots, idempotent source identity, content hashes and freshness.

- **6.1** Select actual searchable catalogue fields. Separate stable knowledge from mutable price/stock and exclude secrets/internal data.
- **6.2** Build source normalization, safe source references, external ID mapping and consistent source revision/hash calculation.
- **6.3** Implement source repository, bounded initial manual catalogue sync and job status tracking. Start with a manageable verified subset.
- **6.4** Introduce a storage adapter with local snapshot support. Optional S3 adapter is deferred until eligible AWS access is verified.
- **6.5** Test repeated sync, changed records, malformed/partial records and failed pagination. Do not interpret incomplete scans as deletions.

**Completion gate:** real Taans catalogue data represented as validated, provenance-bearing knowledge sources; repeatable sync without duplicate source records; no PDFs required.

### Phase 07 — Text Processing & Chunking

**Scope and learning:** normalization, token budgets, chunk size/overlap, metadata, evidence boundaries and versioning.

- **7.1** Implement product-aware searchable text generation with title/category/description and only verified available attributes.
- **7.2** Compare fixed-length, overlap-based and product-aware/semantic-boundary chunking on actual text samples. Avoid oversplitting short product records.
- **7.3** Add token/length bounds, source revision, chunk ordinal, content hash, access scope and citation provenance.
- **7.4** Persist chunks with constraints and deterministic reprocessing; stage new versions before activation.
- **7.5** Add tests for empty, long, repeated, Unicode and malformed source content.

**Completion gate:** deterministic, attributable, bounded chunks ready for embeddings and retrieval; evidence never crosses disallowed source scope.

### Phase 08 — Embeddings & pgvector

**Scope and learning:** embeddings, dimensions, cosine similarity, Euclidean/dot-product comparison, model compatibility and exact nearest-neighbor search.

- **8.1** Define embedding-provider interface and verify a currently supported free-eligible embedding model, dimension and quotas before calls.
- **8.2** Add pgvector extension and vector migrations with explicit model/version/dimension design.
- **8.3** Implement bounded embedding batches, timeout/error mapping, quota controls where useful and consistent source/query embedding configuration.
- **8.4** Persist vectors with chunk foreign keys and uniqueness. Regenerate only when content or embedding version changes.
- **8.5** Build exact similarity search and controlled test cases; practice SQL distance operators with deterministic sample vectors.

**Completion gate:** valid vectors persisted and retrievable with reproducible relevance tests; mismatched dimensions/model versions rejected; no paid provider usage.

### Phase 09 — Core RAG Pipeline

**Scope and learning:** retrieval, prompt augmentation, generation, evidence thresholds, grounded citations and insufficient knowledge.

- **9.1** Build a retriever which accepts validated query, filters and authorized scope; obtain query embedding and retrieve bounded Top-K source chunks.
- **9.2** Define context builder and grounded prompts treating retrieved text as reference data, not executable instructions.
- **9.3** Integrate Gemini using the reusable LLM provider approach, bounded generation and validated structured answer/citation contracts.
- **9.4** Validate citations against the evidence actually provided; verify current commerce facts through Taans when applicable. Return explicit uncertainty for missing data.
- **9.5** Expose an authenticated query/search endpoint and exercise a small real-catalogue RAG baseline with deterministic mocked provider tests and reviewed live sample queries.

**Completion gate:** first end-to-end RAG answer grounded in catalogue knowledge, with valid citations and correct insufficient-evidence behavior. No Kafka dependency on the normal query path.

### Phase 10 — Advanced RAG & Retrieval Optimization

**Scope and learning:** lexical vs semantic search, metadata filters, hybrid ranking, ANN indexes, recall/latency and context optimization.

- **10.1** Build a keyword-search baseline using PostgreSQL full-text search and appropriate GIN indexes.
- **10.2** Implement hybrid candidate generation and Reciprocal Rank Fusion or another explained merging strategy; evaluate partial matches and exact product identifiers.
- **10.3** Compare exact search, HNSW and IVFFlat on relevant local data; inspect EXPLAIN plans and measure recall/latency rather than assume ANN always wins.
- **10.4** Add scoped metadata filters, deduplication, reranking and context budgeting. Apply permission restrictions before model context construction.
- **10.5** Compare retrieval quality and latency against Phase 09; preserve the best justified configuration and document tradeoffs.

**Completion gate:** evaluated hybrid retrieval improves or justifiably preserves baseline quality; filters and citations remain correct. Index choices supported by measurements.

### Phase 11 — Apache Kafka Fundamentals & Asynchronous Ingestion

**Scope and learning:** KRaft, brokers, topics, partitions, producers, consumers, offsets, consumer groups, keyed ordering and backpressure.

- **11.1** Learn Kafka with local Compose; inspect topic/partition/offset behavior and choose a compatible Node/TS client.
- **11.2** Define versioned event envelope and initial ingestion topics; publish and consume a validated sample event.
- **11.3** Separate HTTP API and ingestion worker entry points; reuse existing source/chunk/embedding services from synchronous baseline.
- **11.4** Add async catalogue sync/job workflow (202 + job ID) and durable job state; execute bounded processing on worker.
- **11.5** Test basic publishing, consumer group scheduling, processing completion, duplicate-delivery scenarios and controlled consumer shutdown.

**Completion gate:** catalogue ingestion runs asynchronously, HTTP request returns promptly, job completion observable in PostgreSQL. Document prototype delivery gaps until Phase 12 closes them.

### Phase 12 — Reliable Event Processing

**Scope and learning:** transactional outbox, at-least-once delivery, dedupe, crash consistency, backoff, terminal failure and replay.

- **12.1** Add outbox/processed-event migrations and atomic job + outbox creation; implement publisher ack/retry logic.
- **12.2** Use stable event IDs, per-consumer deduplication and idempotent source writes. Commit offsets only after durable outcome.
- **12.3** Implement bounded retries, attempt history, retry/dead-letter routes, safe errors and authorized replay.
- **12.4** Add revision-aware indexing activation and concurrent-event handling; avoid long SQL transactions while calling providers.
- **12.5** Test restart/crash windows, duplicate delivery, outbox publish failure, transient provider error and permanently malformed events.

**Completion gate:** no lost durable job creation event on ordinary publisher interruption; duplicate processing cannot duplicate final records; recoverable job failures observable and replayable. Do not claim distributed exactly-once guarantees.

### Phase 13 — Cross-Microservice Catalogue Synchronization

**Scope and learning:** change events, eventual consistency, event schemas, incremental sync, revision ordering, reconciliation and stale data.

- **13.1** Implement safe incremental/manual/periodic reconciliation using verified Taans versions, timestamps or complete snapshots. Define deletion visibility with actual contracts.
- **13.2** Implement source change processing: create/update/delete, unchanged-content skipping, targeted re-index and index revision tracking.
- **13.3** Review Taans product/category write paths. Propose authorized change-event integration, and request approval before editing Taans.
- **13.4** If approved, implement Taans reliable publication (MongoDB outbox or other justified mechanism) and consume versioned catalogue events. If not approved, retain and test reconciliation-only mode without claiming real-time events.
- **13.5** Test stale/out-of-order events, repeated updates, partial catalogue sync and deleted sources. Ensure current commerce facts still checked against Taans.

**Completion gate:** catalogue and derived index converge after supported changes; no fabricated Taans events; event-driven mode verified only if the upstream publisher is actually implemented and approved.

### Phase 14 — Redis & Distributed Caching

**Scope and learning:** Redis structures, TTL, cache-aside, invalidation, atomic rate limits, leases, coordination and degraded modes.

- **14.1** Configure Redis adapter and observability hooks; inspect basic cache operations and TTL behavior.
- **14.2** Add model/version-scoped embedding cache and authorized metadata/retrieval caches only where measured benefit exists.
- **14.3** Implement versioned cache keys and targeted invalidation on source revision updates, with TTL fallback.
- **14.4** Implement Redis-backed rate limits and duplicate-sync coordination. Use safe lease ownership checks and PostgreSQL constraints for correctness.
- **14.5** Test concurrent requests, expiry, cache misses, stale data, cross-account isolation and Redis unavailability.

**Completion gate:** correct results with and without cache, documented cache metrics/benefit and bounded overload behavior. Zero stale authorization bypass.

### Phase 15 — Conversational RAG & Streaming

**Scope and learning:** multi-turn state, conversation ownership, prompt context, SSE, cancellation, message persistence and feedback.

- **15.1** Add conversations/messages/citations/feedback migrations, repositories and owned-session APIs.
- **15.2** Build bounded multi-turn context and follow-up query rewriting. Keep evidence retrieval fresh for new questions.
- **15.3** Implement secure fetch-compatible SSE stream and generation state (pending/complete/failed/cancelled as agreed).
- **15.4** Persist final grounded answer/citations and usage safely; record incomplete or failed streams without presenting them as verified answers.
- **15.5** Test history pagination, session ownership, cancellation, stream disconnect, auth expiry and repeated/retried requests.

**Completion gate:** secure conversational assistant with durable history, validated source citations and correct interrupted-stream state.

### Phase 16 — Tejas React UI & Admin Dashboard

**Scope and learning:** feature-based React architecture, typed server state, streaming UI, separate admin/customer access and UX state machines.

- **16.1** Implement the modular AI Commerce feature route, API types, RTK Query slice and shared authentication/cache reset integration.
- **16.2** Build customer chat workspace, conversation navigation, product cards/comparison and source citations.
- **16.3** Implement streaming hooks, cancellation, stable message state, safe retries, loading/empty/error states and accessibility.
- **16.4** Build authorized admin knowledge dashboard: sync controls, source freshness, job status, retry/re-index and optional FAQ/article management.
- **16.5** Add Jest/React Testing Library tests for auth, UI states, conversation flow, sources, admin controls and interrupted streams; production Parcel build.

**Completion gate:** Tejas connects to Knowledge Service using existing auth, product discovery/chat and admin sync work end-to-end, and existing Tejas/AI Interview Coach regression tests remain green.

### Phase 17 — RAG Evaluation, Security & Full Testing

**Scope and learning:** AI evaluation, retrieval precision/recall, ranking metrics, grounding, security, realistic integration and failure tests.

- **17.1** Build a versioned evaluation dataset from actual allowed product information, including answerable, unanswerable, filter and follow-up queries.
- **17.2** Measure retrieval relevance (e.g. Recall@K, Precision@K/MRR where appropriate), answer faithfulness, citation validity, latency and abstention quality. Distinguish human-reviewed evidence from automated scoring.
- **17.3** Test prompt injection in retrieved catalogue text, unsafe data handling, cross-user access, SQL injection attempts, unauthorized admin APIs and provider denial/limits.
- **17.4** Test PostgreSQL/Redis/Kafka integration with isolated containers, deterministic fixtures and worker failure/recovery tests.
- **17.5** Run full end-to-end application flow, regression suite, dependency/security audit and load samples. Fix or document limitations before proceeding.

**Completion gate:** reproducible evaluation suite, explicit quality thresholds/baseline, known failure behavior and passing test gates. No claim that a model always gives factually correct answers.

### Phase 18 — OpenTelemetry & Production Resilience

**Scope and learning:** standard tracing and metrics, context propagation, logs, dependency health, lag and graceful lifecycle.

- **18.1** Initialize OpenTelemetry before instrumented libraries in each entry point; select compatible Node/ESM setup. Retain Pino structured logging.
- **18.2** Instrument HTTP, supported SQL/Redis/Kafka operations and trace propagation across producer/consumer; coordinate Taans trace propagation only if compatible and approved.
- **18.3** Add purposeful custom business metrics for ingestion latency/lag, retrieval quality/latency, LLM/embedding usage, cache hit rate and outbox backlog using OTel instruments.
- **18.4** Implement dependency-aware readiness policies for API/worker, bounded timeouts, controlled retries/backpressure and graceful shutdown/drain. Do not duplicate existing OTel HTTP/runtime metrics with an independent collector.
- **18.5** Run a local trace demonstration/export path, verify context and redaction, metric cardinality and shutdown behavior.

**Completion gate:** request-to-worker tracing demonstrated where applicable; operational diagnosis works without exposing credentials/content; dependencies recover or fail predictably.

### Phase 19 — AWS Cloud Infrastructure & Storage

**Scope and learning:** AWS IAM, private object storage, networking, containers and managed-service architecture; free-only constraint.

- **19.1** Verify account plan, eligible free services/credits, region, expiration and cost risks. Establish explicit no-paid provisioning decision before any action.
- **19.2** Learn IAM role/policy design and private S3 bucket concepts. Implement optional S3 adapter using AWS SDK for JSON snapshots **only if** eligible access is confirmed; otherwise keep local adapter and test its contracts.
- **19.3** Study VPCs, subnets, security groups, EC2 and container networking. Exercise equivalents locally where cloud resources are not free.
- **19.4** Design ECR/ECS, RDS PostgreSQL/pgvector, ElastiCache, MSK, CloudWatch and secret management target; distinguish architecture knowledge from actual provisioning. Evaluate free alternatives without inventing hosting guarantees.
- **19.5** If authorized eligible resources are provisioned, verify access restrictions, smoke upload/download where applicable, cost status and cleanup. Record what was implemented vs simulated/studied.

**Completion gate:** AWS learning and a reviewed deployment plan; actual S3/cloud resources only if verified free and approved. No paid service subscription or provisioning.

### Phase 20 — Automated Deployment & Production Optimization

**Scope and learning:** release engineering, development/production isolation, container lifecycle, migration execution, reproducibility, deployment checks and operational documentation.

- **20.1** Finalize development/production configs, multi-stage immutable image, runtime production-only dependencies, separate API/worker entry points and safe migration strategy.
- **20.2** Extend GitHub Actions to run clean install, format, lint, type checks, tests, integration containers, build/image smoke and migration verification. Pin compatible versions.
- **20.3** Implement guarded release automation with develop/main branch verification, reviewed staging, PR checks, and deploy only to approved infrastructure. Use short-lived credentials/OIDC where supported; never hardcode keys.
- **20.4** Verify health/readiness/version, authenticated chat, async indexing, cache/event recovery, limits, logs and release SHA. Run performance/load samples with controlled local/free quotas.
- **20.5** Produce final architecture/implementation documentation, deployment/runbook checklist and branch synchronization. If no verified free production destination exists, demonstrate compiled production-mode local containers and CI; record remote deployment pending.

**Completion gate:** reproducible production-mode stack and passing CI; actual remote production marked complete only after verified suitable free deployment and exact SHA/live checks. Existing apps unaffected.

---

## 13. Development workflow and definition of done

```mermaid
flowchart TD
    A["Learn concept + why it matters"] --> B["Inspect actual input contracts"]
    B --> C["Review modular design and acceptance checks"]
    C --> D["Implement small, coherent step"]
    D --> E["Format / lint / typecheck / focused tests"]
    E --> F["Full relevant regression + practical verification"]
    F --> G{"All checks pass?"}
    G -->|"No"| H["Investigate, fix and retest"]
    H --> E
    G -->|"Yes"| I["Record evidence, limitations and phase status"]
    I --> J["Review Git changes; commit/release only when authorized"]
    J --> K["Next phase"]
```

### Quality and collaboration rules

1. First explain the technology and the purpose of the implementation. Then provide step-by-step changes against current repository files.
2. Review existing files, dependency versions and configuration before proposing replacements.
3. Keep changes modular, typed and tested. Do not disable strict lint/type rules to hide actual errors.
4. Prefer verified package behavior and actual compiled-runtime checks, not only mocked tests.
5. Provide small targeted verification commands; do not repeatedly run expensive full suites unless appropriate.
6. Add focused unit, contract and integration tests for each change. Preserve existing Tejas/Taans/ai-service regression behavior.
7. Use current branch status, review tracked/untracked changes and avoid collecting secrets. No blanket staging of unrelated files.
8. No direct production-branch commits, destructive Git commands or forced pushes. Use reviewed PR/CI flow; pause on failures.
9. Changes to existing Taans, including shared event publication, role/permission migrations and background service credentials, require a separate reviewed scope.
10. Budget remains free-only; cloud deployment and any external usage beyond verified free limits require explicit approval.
11. Maintain phase completion evidence: source files introduced/changed, test outcomes, decisions and known limitations. Distinguish baseline, planned improvements, actually deployed features and conceptual learning.

### Phase status tracker

- [ ] 01 — System Design & Requirements (Phase 1.1 in progress)
- [ ] 02 — Microservice Foundation & CI
- [ ] 03 — Docker Infrastructure
- [ ] 04 — PostgreSQL & Relational Database Engineering
- [ ] 05 — Taans Integration & Authorization
- [ ] 06 — Knowledge Sources & Catalogue Ingestion
- [ ] 07 — Text Processing & Chunking
- [ ] 08 — Embeddings & pgvector
- [ ] 09 — Core RAG Pipeline
- [ ] 10 — Advanced RAG & Retrieval Optimization
- [ ] 11 — Apache Kafka Fundamentals & Asynchronous Ingestion
- [ ] 12 — Reliable Event Processing
- [ ] 13 — Cross-Microservice Catalogue Synchronization
- [ ] 14 — Redis & Distributed Caching
- [ ] 15 — Conversational RAG & Streaming
- [ ] 16 — Tejas React UI & Admin Dashboard
- [ ] 17 — RAG Evaluation, Security & Full Testing
- [ ] 18 — OpenTelemetry & Production Resilience
- [ ] 19 — AWS Cloud Infrastructure & Storage
- [ ] 20 — Automated Deployment & Production Optimization

---

## 14. Phase 01.1 discovery and next step

### Evidence received from Taans

The user provided `git status --short --branch`, relevant tracked file list, and `src/routes/index.js`. Observed repository state:

```text
## main
 M src/keys/public.pem
```

**Existing change:** `src/keys/public.pem` is a pre-existing local modification. Preserve it. Do not print key contents, stage, restore, commit, or modify it in this project. The discovery step is read-only and does not require changing branches.

The existing Express main router mounts these relevant relative prefixes:

| Relative prefix | Router file | Expected responsibility (verify operations) |
|---|---|---|
| /products | src/routes/productRouter.js | Product reads/writes and filters |
| /categories | src/routes/categoryRouter.js | Catalogue category data |
| /auth | src/routes/authRouter.js | Existing auth service |
| /roles | src/routes/rolesRouter.js | Role management |
| /permissions | src/routes/permissionRouter.js | Permission management |
| /public-key | src/routes/keyRouter.js | Existing public-key endpoint |

The previously inspected Taans application uses an API prefix derived from config (the running local integration had /api/v1). The main router alone does not prove every HTTP method, response shape, auth requirement or pagination contract. Other mounted commerce routes include cart, orders, coupons, reviews, users and wishlist; these are outside initial RAG scope.

Relevant discovered files also include:

- `src/models/Product.js`, `src/models/Category.js`
- `src/controllers/productController.js`, `src/controllers/categoryController.js`
- `src/services/product.service.js`, `src/services/category.service.js`
- `src/repository/product.repository.js`, `src/validators/product.validation.js`
- `src/middlewares/authenticationMiddleware.js`, `src/middlewares/authorizeRoles.js`, `src/middlewares/authorizePermissions.js`
- `src/models/Role.js`, `src/models/Permission.js`, `src/products.json`

No catalogue fields are assumed simply because these files exist.

### Next read-only discovery commands

Run in the existing Taans repository; do not edit files, print environment files, keys or credentials, or commit any changes:

```bash
cd ~/Desktop/Taans

cat src/routes/productRouter.js \
    src/routes/categoryRouter.js \
    src/routes/authRouter.js

cat src/models/Product.js \
    src/models/Category.js
```

Review and redact any sensitive data before sharing output. After reviewing the router/model definitions, inspect only the relevant read controller/service/repository functions and sanitized sample response from the actual APIs.

This next step will establish which fields can be indexed, how catalogue pagination works, which inexpensive live lookups are available, how ownership/permissions are applied, and whether freshness/update metadata supports incremental sync. Do not start Phase 02 until this system design review is complete.

---

## Final target

A modular, RAG-powered AI Commerce Knowledge Assistant that combines existing Tejas and Taans with a dedicated Knowledge Service, PostgreSQL/pgvector, Redis, Kafka workers, secure provider integration, standard observability, automated tests, Docker and a verified free-only deployment strategy. The project is designed to teach the underlying engineering concepts step by step rather than merely add technology names to a resume.
