# SmartStock frontend

The React and Vite client provides sign-in, shop registration, organization
selection and switching, session restoration, and a responsive inventory
workspace shell. Inventory, supplier, and purchase-order pages use the
corresponding tenant-scoped APIs. Reporting, team invitations, and settings
remain previews or coming soon. Dashboard figures and activity are illustrative
examples, not business data.

## Setup

Use Node.js 20 or newer. From this directory:

```powershell
npm install
npm run dev
```

The default public API base URL is `http://localhost:5000/api`. To override it,
set `VITE_API_BASE_URL` in the shell or a local client `.env` file using the
example in `.env.example`. The server must allow the client origin through its
existing `CLIENT_URL` configuration and use credentialed CORS for the HttpOnly
refresh cookie. Do not put backend secrets in the client environment; Vite
exposes `VITE_` variables to the browser.

Run the API from the workspace root in one PowerShell terminal:

```powershell
Set-Location C:\Users\ra719\Documents\SmartStock\server
npm install
npm run dev
```

Run the client from a second terminal:

```powershell
Set-Location C:\Users\ra719\Documents\SmartStock\client
npm install
npm run dev
```

In the client terminal, use these commands for verification:

```powershell
npm run build
npm run lint
```

## Session handling

The client uses the server's `/api/auth/register`, `/login`, `/refresh`,
`/logout`, `/switch-org`, and `/me` endpoints. Access tokens are held in memory
only. Axios sends credentialed requests and shares one in-flight refresh across
concurrent expired-token responses. The refresh token stays in the server's
HttpOnly cookie. The only browser storage used by this client is the selected
light/dark theme preference.

The server remains responsible for authorization, tenant scope, and plan
restrictions. The client hides unavailable controls but does not replace server
checks.

## Purchase orders

The purchase-orders page supports searching and filtering paginated orders,
creating and editing drafts, marking drafts sent, cancelling eligible orders,
and recording partial or full receipts. Receiving retries reuse the saved
idempotency key and payload when the previous request's outcome is uncertain.
Owners and managers on Pro or Business can make changes; Free-plan users and
staff have read-only access. Staff do not see order costs or totals. The server
remains authoritative for role, tenant, plan, and quantity validation.
