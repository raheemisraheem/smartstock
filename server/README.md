# SmartStock API

## Setup

Use Node.js 20 or newer. From this directory, install dependencies with `npm install`.
Configure the existing `.env` file manually; do not replace it. The required settings are
`MONGODB_URI`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`. The two JWT secrets must be
different and at least 32 random bytes each. `PORT`, `CLIENT_URL`, and `NODE_ENV` are
optional (`5000`, `http://localhost:5173`, and development mode are the defaults).

Generate each signing secret independently with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

The test suite starts an isolated, in-memory MongoDB replica set; it does not connect to
the application database. The test environment skips dotenv file loading and uses its
own generated database URI.

## Authentication

Successful registration and login return an access JWT in the JSON body and set an
HttpOnly refresh-token cookie. Keep the access token in application memory and send it as
`Authorization: Bearer <accessToken>`; do not persist it in localStorage. Refresh requests
use the cookie automatically. In production the cookie is `Secure`; in development it
is not, to support local HTTP development. The cookie is `SameSite=Lax` and scoped to
`/api/auth`.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create the user, Free-plan organization, owner membership, default location, and session atomically. Body: `{ "shopName", "name", "email", "password" }`. |
| `POST` | `/api/auth/login` | Sign in. Body: `{ "email", "password", "orgId?" }`. If a user has several organizations and no last-active organization, returns `409 ORGANIZATION_SELECTION_REQUIRED` with choices. |
| `POST` | `/api/auth/refresh` | Rotate the refresh token from the HttpOnly cookie. Reuse of a revoked token invalidates its token family. |
| `POST` | `/api/auth/logout` | Revoke every active refresh token in the presented token family and clear its cookie. Other login sessions remain active. |
| `POST` | `/api/auth/switch-org` | Switch to an active membership. Requires a bearer access token. Body: `{ "orgId" }`. Returns a new access token and refresh cookie. |
| `GET` | `/api/auth/me` | Return the authenticated user and organization memberships. Requires a bearer access token. |
| `GET` | `/api/organizations/:orgId` | Read organization plan/name details. Requires active membership, matching authenticated tenant, and owner or manager role. A different tenant ID returns `404`. |
| `GET` | `/api/suppliers` | Search and paginate active suppliers in the current organization. All active roles may read. |
| `GET` | `/api/suppliers/:id` | Read one active supplier in the current organization. |
| `POST` | `/api/suppliers` | Create a supplier. Owner/manager only. Free organizations are limited to five active suppliers; Pro and Business are unlimited. |
| `PATCH` | `/api/suppliers/:id` | Update supplier contact and lead-time details. Owner/manager only. |
| `DELETE` | `/api/suppliers/:id` | Soft-archive a supplier. Owner/manager only; blocked while an active product references it. |
| `GET` | `/api/products?supplierId=:id` | Filter active products by an active supplier in the same organization. |
| `GET` | `/api/purchase-orders` | Search and paginate tenant purchase orders; optional `status`, `search`, `page`, and `limit`. |
| `GET` | `/api/purchase-orders/:id` | Read a tenant purchase order. Staff cannot view unit costs or totals. |
| `POST` | `/api/purchase-orders` | Create a draft on Pro/Business. Body: `{ "supplierId": "<id>", "locationId": "<id>", "items": [{ "productId": "<id>", "variantId": "<optional id>", "qtyOrdered": 1, "unitCost": 100 }] }`; a variant ID is required for variant-tracked products. Costs are integer paise and totals are server-calculated. |
| `PATCH` | `/api/purchase-orders/:id` | Edit supplier, location, or full item list while the order is a draft. |
| `POST` | `/api/purchase-orders/:id/send` | Transition a draft to sent. |
| `POST` | `/api/purchase-orders/:id/cancel` | Cancel a draft or sent order. |
| `GET` | `/api/health` | Report API and MongoDB connection status. |

Validation errors return `400`; invalid credentials and invalid/expired tokens return
`401`; suspended or removed membership returns `403`. API errors use
`{ "error": { "code": "...", "message": "..." } }`.

Supplier records are organization-scoped. Optional contact fields are `contactName`,
`email`, `phone`, `gstin`, and `address`; `leadTimeDays` defaults to zero. Supplier
archival sets `isActive` to false and retains the record.

Purchase orders are organization-scoped. Free organizations can read but cannot
write purchase orders; Pro and Business organizations may create and update drafts.
Owners/managers may write, while staff are read-only and do not receive unit costs
or totals. Numbers use an atomic organization/year counter and the UTC calendar
year in `PO-YYYY-NNNN`. Each item starts with `qtyReceived: 0`; this phase has no
receiving or stock mutation. Only draft-to-sent and draft/sent-to-cancelled
transitions are supported. Open orders prevent referenced suppliers, locations,
products, and variants from being archived or deactivated.

## Run

```powershell
npm run dev
npm start
npm test
```

`npm run dev` uses nodemon; `npm start` starts the API directly. Transactions require a
MongoDB replica set, as provided by MongoDB Atlas and the isolated test replica set.
