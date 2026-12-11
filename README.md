# SmartStock

SmartStock is a multi-tenant inventory management application for small shops. It provides organization-aware authentication, catalog management, location-based stock tracking, and an auditable transactional stock ledger.

## Problem

Small businesses need a reliable way to organize products and locations, control who can make stock changes, and see an accurate history of inventory movement. SmartStock keeps stock balances separate from product records and records stock changes in an append-only ledger.

## Implemented

- Registration, login, session restoration, organization membership, role-based access, and logout.
- Tenant-scoped products, categories, variants, locations, and zero-initialized stock levels.
- Tenant-scoped supplier management with role controls, soft archival, product linking, and plan limits.
- Tenant-scoped purchase orders with atomic numbering, plan gating, cost totals, partial/full receiving, and an auditable stock ledger.
- Transactional stock-in, stock-out, damage, and absolute adjustment operations.
- Per-organization idempotency protection and stock movement history.
- Inventory search, filters, pagination, status indicators, and dashboard summaries.
- Responsive React workspace with light/dark themes and INR price formatting.

## Feature status

| Feature | Status |
| --- | --- |
| Authentication, organizations, memberships, and RBAC | Implemented |
| Products, categories, variants, locations, and suppliers | Implemented |
| Stock operations, movement ledger, inventory summary | Implemented |
| Purchase orders | Backend and frontend implemented |
| Reports | Deferred; the route is a placeholder |
| Team invitations | Deferred; membership/RBAC exists, invitations do not |
| Settings | Deferred; organization settings UI is a placeholder |
| Notifications | Deferred; the shell popover is only an empty-state UI |
| Payments, AI forecasting, and real-time sockets | Not implemented |

Do not treat placeholder pages or empty notification UI as operational features.

## Technology

- Frontend: React, Vite, React Router, TanStack Query, Axios, Tailwind CSS, Lucide React, Recharts.
- Backend: Node.js, Express, Mongoose, Zod, JWT, and MongoDB.
- Automated backend integration tests: Node's test runner, Supertest, and `mongodb-memory-server` replica sets.

## Architecture

```text
client/  React/Vite single-page application
server/  Express REST API and Mongoose data services
MongoDB  Tenant-scoped application data
```

The browser sends API requests to the same-origin `/api` path. Vercel routes `/api/*` to one Node.js Function running the Express application and serves the React/Vite build as static assets. The Express API authenticates requests and derives the active organization from verified membership context. Database queries and stock operations are scoped to that organization. StockLevel contains current balances; StockLog stores historical changes and is not exposed through update/delete endpoints.

## Database overview

- `Organization`, `User`, and `Membership`: tenants, accounts, and role-bearing membership.
- `Location`: organization stock locations.
- `Category`, `Product`, `ProductVariant`, and `Supplier`: tenant-scoped catalog data and supplier references.
- `PurchaseOrder`, `PurchaseOrderReceipt`, and `Counter`: tenant-scoped purchase orders, immutable idempotent receipts, and per-organization yearly number sequences.
- `StockLevel`: integer quantities per organization, location, product, and optional variant.
- `StockLog`: movement type, signed quantity delta, before/after balances, reason/reference, actor, and idempotency metadata.

Stock operations update StockLevel and append StockLog in the same MongoDB transaction. Transactional deployments therefore require an Atlas replica set or another MongoDB replica-set deployment.

## Local setup

Use separate PowerShell terminals. Install dependencies in each application directory:

```powershell
Set-Location 'C:\path\to\SmartStock\server'
npm install
```

```powershell
Set-Location 'C:\path\to\SmartStock\client'
npm install
```

Create local environment files from the templates without overwriting existing files, then fill in local values:

```powershell
Set-Location 'C:\path\to\SmartStock\server'
Copy-Item .env.example .env
```

```powershell
Set-Location 'C:\path\to\SmartStock\client'
Copy-Item .env.example .env
```

Configure these variables; never commit populated environment files:

| Application | Variable | Purpose |
| --- | --- | --- |
| Server | `PORT` | Local HTTP port; Vercel Functions do not use a listening port |
| Server | `NODE_ENV` | `development` locally; set by Vercel for deployments |
| Server | `MONGODB_URI` | MongoDB Atlas connection string; set in Vercel |
| Server | `CLIENT_URL` | Exact app origin used for CORS and refresh/logout Origin checks |
| Server | `VERCEL_URL` | Vercel system variable; Preview fallback when `CLIENT_URL` is unset |
| Server | `JWT_ACCESS_SECRET` | Private signing secret; set in Vercel |
| Server | `JWT_REFRESH_SECRET` | Separate private signing secret; set in Vercel |
| Client | `VITE_API_BASE_URL` | `/api` for same-origin frontend/API requests |
| Client | `API_PROXY_TARGET` | Local Vite proxy target only; defaults to `http://127.0.0.1:5000` |

Use distinct, randomly generated JWT secrets in production and store them only in Vercel environment settings. `VITE_API_BASE_URL` is public browser configuration and must not contain credentials. The app uses `/api` in Vercel and locally; Vite proxies local `/api` calls to the Express development server. Production requires `CLIENT_URL`; Preview deployments can derive it from Vercel's `VERCEL_URL` if no explicit `CLIENT_URL` is set. If using a Preview alias rather than the canonical deployment URL, set `CLIENT_URL` to that exact alias origin.

Start the API and frontend in separate terminals:

```powershell
Set-Location 'C:\path\to\SmartStock\server'
npm run dev
```

Vite's `/api` proxy keeps the browser on its own origin while forwarding requests to the local Express server.

```powershell
Set-Location 'C:\path\to\SmartStock\client'
npm run dev
```

## API overview

All application APIs are under `/api`.

- `/api/auth/*`: registration, login, refresh, logout, and session operations.
- `/api/organizations/*`: organization and membership context.
- `/api/products`, `/api/categories`, `/api/locations`, `/api/suppliers`: tenant-scoped catalog and supplier operations.
- `/api/purchase-orders`: tenant-scoped purchase-order listing, detail, draft create/edit, send, cancel, and partial/full receiving.
- `/api/inventory`, `/api/dashboard/summary`: stock records and dashboard metrics.
- `/api/stock/restock`, `/api/stock/sell`, `/api/stock/adjust`, `/api/stock/damage`: transactional stock mutations.
- `/api/stock/movements`, `/api/stock/movements/:id`: tenant-scoped read-only movement history.
- `/api/health`: unauthenticated service/database health check for the hosting platform.

Request schemas are validated server-side. Product/catalog management and stock operation permissions are enforced by the API.
Owners and managers can create, edit, and archive suppliers; staff can read them.
Free organizations can have up to five active suppliers; Pro and Business plans
have no supplier cap. Suppliers linked to active products cannot be archived.
Purchase orders are available as read-only data on Free and writable on Pro and
Business. Owners/managers can create and edit drafts, send drafts, receive sent
orders, and cancel draft or sent orders before any receiving; staff can read orders
but cannot see unit costs or totals. Numbers use `PO-YYYY-NNNN` with a UTC calendar
year and an atomic per-organization sequence. Totals are calculated by the API in
integer paise. Create requests require a tenant-scoped UUID idempotency key; the
canonical payload hash, order, and number sequence commit atomically, and retries
return the original order without consuming another number. The partial unique
index leaves legacy keyless orders valid. Receipt requests carry stable PO item IDs, positive safe integer
quantities, and an idempotency key. PO quantities, receipt records, stock levels,
and immutable stock logs are updated atomically; retries with the same key and
payload do not repeat stock changes. Partially received orders cannot be cancelled
and continue to protect their supplier, location, product, and variant references
from archival/deactivation. The frontend supports search, pagination, status
filters, draft editing, order actions, and partial/full receiving. It preserves
the receipt key and payload across ambiguous retries; server-side validation and
authorization remain authoritative.

## Testing and quality checks

Backend tests use an in-memory MongoDB replica set; they do not need the application's Atlas connection string:

```powershell
Set-Location 'C:\path\to\SmartStock\server'
npm test
```

Frontend lint and production build:

```powershell
Set-Location 'C:\path\to\SmartStock\client'
npm run lint
npm run build
```

No test or build result should be inferred from this documentation; run the commands for the current checkout.

## Deployment preparation

Deployment configuration is prepared but has not been deployed.

### Single-project Vercel deployment

1. Import the repository and set the Vercel project root directory to the repository root, not `client` or `server`.
2. Set the Framework Preset to **Other** and the Functions runtime to **Node.js 24.x**. The root `vercel.json` configures installation, frontend build, static output, the API function, and request rewrites.
3. Keep the configured commands: `npm ci --prefix server && npm ci --prefix client` for installation, `npm run build --prefix client` for build, and `client/dist` for output.
4. Vercel discovers `api/index.js` as a Node.js Function. `/api` and `/api/*` rewrites are listed before the SPA fallback; the function restores the original API path before dispatching to Express.
5. Set the Environment Variables below for Production, Preview, and Development as appropriate. Do not set `VITE_API_BASE_URL` to a separate backend host; use `/api`.
6. Configure MongoDB Atlas network access for Vercel's outbound connections. Vercel egress addresses may not be fixed on all plans; use the narrowest network access option supported by the selected Vercel plan and Atlas configuration.
7. Keep the Vercel Function in a region near the Atlas cluster. No region is hard-coded because the Atlas region is deployment-specific.

Required Vercel environment variables:

| Variable | Production | Preview / Development |
| --- | --- | --- |
| `MONGODB_URI` | Production Atlas database URI | Prefer a separate non-production database URI |
| `JWT_ACCESS_SECRET` | Unique random secret, at least 32 bytes | Separate non-production value |
| `JWT_REFRESH_SECRET` | Different unique random secret, at least 32 bytes | Separate non-production value |
| `CLIENT_URL` | Exact HTTPS production origin | Exact preview origin, or allow the `VERCEL_URL` fallback |
| `VITE_API_BASE_URL` | `/api` | `/api` |

`NODE_ENV`, `VERCEL_ENV`, and `VERCEL_URL` are supplied by Vercel. `PORT` is only used by local Express development. The client and API share one origin, so refresh cookies remain host-only and do not depend on third-party-cookie exceptions. Cookies remain `HttpOnly`, `Secure` in production, `SameSite=Lax`, and scoped to `/api/auth`; refresh/logout also require the exact configured Origin.

The database connector caches one connection promise per warm function process, reuses the established Mongoose connection, and caps each instance's pool. Vercel may still create multiple function instances, each with its own pool; Atlas connection capacity must account for instance scaling.

### Serverless rate limiting

The global (300/minute) and authentication (10/minute) Express limits use an
atomic MongoDB-backed store, so counters are shared across Vercel function
instances. Counter identifiers are hashed, and MongoDB TTL indexes expire old
windows. Rate limiting depends on Atlas availability and adds a database write
to each limited request; it is defense-in-depth, not a replacement for platform
firewall controls or broader denial-of-service protection. The public health
route bypasses the global limiter so it remains observable during database
outages.

## Dependency review

Review dependencies without automatically applying changes:

```powershell
Set-Location 'C:\path\to\SmartStock\client'
npm audit
```

```powershell
Set-Location 'C:\path\to\SmartStock\server'
npm audit
```

Review audit output and test deliberate dependency updates. Do not use `npm audit fix --force`.

## Git safety checks

From the project root, check ignored environment files and inspect pending changes without printing environment-file contents:

```powershell
git check-ignore -v server\.env client\.env
git status --short
git diff --check
git diff --name-only
git diff -- . ':!**/.env' ':!**/.env.*'
git diff --cached --name-only
git diff --cached --check
git diff --cached -- . ':!**/.env' ':!**/.env.*'
```

Review the listed staged and unstaged file names before staging anything. Keep populated environment files unstaged; `.env.example` templates are safe to track.

## Limitations and roadmap

- Reporting workflows, team invitations, organization settings, and real notifications.
- Additional integration/browser tests for production cookie, CORS, and deployment behavior.
- Production monitoring, backups, and operational runbooks.

Deployment URLs and provider secrets are intentionally not included.
