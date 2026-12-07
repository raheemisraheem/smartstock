# SmartStock

SmartStock is a multi-tenant inventory management application for small shops. It provides organization-aware authentication, catalog management, location-based stock tracking, and an auditable transactional stock ledger.

## Problem

Small businesses need a reliable way to organize products and locations, control who can make stock changes, and see an accurate history of inventory movement. SmartStock keeps stock balances separate from product records and records stock changes in an append-only ledger.

## Implemented

- Registration, login, session restoration, organization membership, role-based access, and logout.
- Tenant-scoped products, categories, variants, locations, and zero-initialized stock levels.
- Transactional stock-in, stock-out, damage, and absolute adjustment operations.
- Per-organization idempotency protection and stock movement history.
- Inventory search, filters, pagination, status indicators, and dashboard summaries.
- Responsive React workspace with light/dark themes and INR price formatting.

## Feature status

| Feature | Status |
| --- | --- |
| Authentication, organizations, memberships, and RBAC | Implemented |
| Products, categories, variants, and locations | Implemented |
| Stock operations, movement ledger, inventory summary | Implemented |
| Suppliers | Deferred; the Suppliers route is a placeholder |
| Purchase orders | Deferred; the route is a placeholder |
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

The browser sends API requests to the configured API base URL. The Express API authenticates requests and derives the active organization from verified membership context. Database queries and stock operations are scoped to that organization. StockLevel contains current balances; StockLog stores historical changes and is not exposed through update/delete endpoints.

## Database overview

- `Organization`, `User`, and `Membership`: tenants, accounts, and role-bearing membership.
- `Location`: organization stock locations.
- `Category`, `Product`, and `ProductVariant`: catalog data.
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

Create local environment files from the safe templates without overwriting existing files, then fill them with local values:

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
| Server | `PORT` | HTTP port; Render supplies this in production |
| Server | `NODE_ENV` | `development` locally, `production` on Render |
| Server | `MONGODB_URI` | MongoDB connection string |
| Server | `CLIENT_URL` | Required exact browser application origin allowed by the API |
| Server | `JWT_ACCESS_SECRET` | Private signing secret for access tokens |
| Server | `JWT_REFRESH_SECRET` | Private signing secret for refresh tokens |
| Client | `VITE_API_BASE_URL` | Required API origin and `/api` path, set for each environment |

Use distinct, randomly generated JWT secrets in production and store them only in the hosting provider's secret environment settings. `VITE_API_BASE_URL` is public browser configuration; it must not contain credentials. The client refuses to start without this value, and the API refuses to start without `CLIENT_URL`.

Start the API and frontend in separate terminals:

```powershell
Set-Location 'C:\path\to\SmartStock\server'
npm run dev
```

```powershell
Set-Location 'C:\path\to\SmartStock\client'
npm run dev
```

## API overview

All application APIs are under `/api`.

- `/api/auth/*`: registration, login, refresh, logout, and session operations.
- `/api/organizations/*`: organization and membership context.
- `/api/products`, `/api/categories`, `/api/locations`: catalog and location operations.
- `/api/inventory`, `/api/dashboard/summary`: stock records and dashboard metrics.
- `/api/stock/restock`, `/api/stock/sell`, `/api/stock/adjust`, `/api/stock/damage`: transactional stock mutations.
- `/api/stock/movements`, `/api/stock/movements/:id`: tenant-scoped read-only movement history.
- `/api/health`: unauthenticated service/database health check for the hosting platform.

Request schemas are validated server-side. Product/catalog management and stock operation permissions are enforced by the API.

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

Deployment configuration is provided, but the application has not been deployed.

### Vercel frontend

1. Import the repository and set the Vercel project root directory to `client`.
2. Use `npm install` as the install command, `npm run build` as the build command, and `dist` as the output directory.
3. Configure `VITE_API_BASE_URL` to the backend API origin ending in `/api`.
4. `client/vercel.json` rewrites browser routes to the SPA entry point.

### Render backend

1. Create a Render Blueprint from the root `render.yaml`, or create a Node web service with `server` as its root directory.
2. Use `npm install` for build and `npm start` for start.
3. Set `MONGODB_URI`, `CLIENT_URL`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` in Render's environment settings. Set `NODE_ENV=production`; Render provides `PORT`.
4. Configure the Render health check to `/api/health`.
5. Restrict MongoDB network access and database privileges to the application's needs.

### Browser cookie compatibility

The default Vercel and Render hostnames are on different sites. Browser restrictions on third-party cookies can prevent a refresh cookie from being stored or sent, even when cross-origin credentials are enabled.

For production, use a custom domain with frontend and API on sibling subdomains of the same registrable domain (for example, `app.example.com` and `api.example.com`). Configure `CLIENT_URL` to the exact HTTPS frontend origin and `VITE_API_BASE_URL` to the API origin. The refresh cookie is secure, host-only, `SameSite=Lax`, and scoped to `/api/auth`; sibling subdomains are same-site, avoiding third-party-cookie dependence. Cookie-based refresh and logout requests also require an exact `Origin` match to `CLIENT_URL`. Do not copy the example domains literally. With unrelated provider hostnames, the current `SameSite=Lax` cookie will not support cross-site fetches reliably. Do not change it to `SameSite=None` without re-evaluating and testing CSRF protections; browsers may still block third-party cookies.

The API trusts one reverse-proxy hop in production for client IP handling by rate limits. This assumes the hosting platform terminates and sanitizes forwarded headers before forwarding requests.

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
git check-ignore -v server/.env client/.env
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

- Supplier management and supplier reference validation.
- Purchase orders, reporting workflows, team invitations, organization settings, and real notifications.
- Additional integration/browser tests for production cookie, CORS, and deployment behavior.
- Production monitoring, backups, and operational runbooks.

Deployment URLs and provider secrets are intentionally not included.
