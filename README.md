# 🧼 Fadila Sales Enterprise

Sales, inventory, credit-invoicing, and financial reporting system for a soap and chemicals enterprise in Ghana (currency: `GH₵`), built with **MongoDB**, **Express 5**, **React 19**, **Vite**, and **Node.js**.

---

## 📋 Prerequisites

- **Node.js** v18+ (tested with v26.7.0)
- **MongoDB** (MongoDB Atlas or a local MongoDB **Replica Set** — required for multi-document transactions during atomic POS checkout)

---

## 📦 Installation

### 1. Backend Dependencies
```bash
cd backend
npm install
```

### 2. Frontend Dependencies
```bash
cd frontend
npm install
```

---

## ⚙️ Environment Variables

Copy the example files and supply your own values (never commit real `.env` files):

### Backend (`backend/.env`)
Copy [`backend/.env.example`](backend/.env.example) to `backend/.env`:
- `PORT` — API port (default `4000`)
- `NODE_ENV` — `development` or `production`
- `MONGODB_URI` — MongoDB Atlas or local replica-set connection string
- `JWT_SECRET` — **Required** (minimum 32 random characters in production; minimum 8 characters in development; server refuses to start if missing or weak)
- `BCRYPT_ROUNDS` — Password hashing rounds (`10`–`12`, default `10`)
- `FRONTEND_URL` — Deployed Vercel frontend origin allowed by CORS
- `DEFAULT_CEO_EMAIL` / `DEFAULT_CEO_PASSWORD` — Optional initial CEO credentials used **only** if no CEO account exists yet (never use weak defaults in production; leave blank after setup)

### Frontend (`frontend/.env`)
Copy [`frontend/.env.example`](frontend/.env.example) to `frontend/.env`:
- `VITE_API_URL` — Required for production builds (e.g., `https://your-backend.onrender.com/api`). In local development, Vite proxies `/api` to `http://localhost:4000`.

---

## 🔐 Initial CEO Account Setup

1. Ensure `MONGODB_URI` and `JWT_SECRET` are configured in `backend/.env`.
2. Either:
   - Run the dedicated setup script once:
     ```bash
     cd backend
     node scripts/seed-ceo.js <ceo-email> "<StrongPassword!123>"
     ```
   - Or temporarily set `DEFAULT_CEO_EMAIL` and a strong `DEFAULT_CEO_PASSWORD` (8+ chars with uppercase, lowercase, number, and symbol) in `backend/.env` before the first server start, then remove `DEFAULT_CEO_PASSWORD` afterward.
3. Passwords are never logged to stdout and are always hashed with `bcrypt`.

---

## 🚀 Running Locally

### Start the Backend
```bash
cd backend
npm run dev   # or: npm start
```
> **Note on Transactions:** Atomic multi-item checkout (`POST /api/sales/checkout`) uses MongoDB multi-document transactions. If you connect to a **standalone** local `mongod`, checkout will safely return HTTP `503` instead of performing partial writes. Use MongoDB Atlas or start local `mongod` with `--replSet rs0` and run `rs.initiate()`.

### Start the Frontend
```bash
cd frontend
npm run dev
```
The frontend runs on `http://localhost:3000` and proxies `/api` requests to `http://localhost:4000`.

---

## 🧪 Automated Testing & Quality Checks

### Backend Integration & Transaction Tests
The backend test suite uses Node's built-in test runner (`node --test`). If `TEST_MONGO_URI` is not provided, the test harness automatically starts an isolated ephemeral MongoDB replica set (`--replSet rs0`) on a free local port using the installed `mongod` binary, runs all tests, and cleans up afterward:
```bash
cd backend
npm test
```
To point tests at an existing replica-set test database instead:
```bash
TEST_MONGO_URI="mongodb://127.0.0.1:27017/fadila_test?replicaSet=rs0" npm test
```

### Frontend Tests, Lint & Build
```bash
cd frontend
npm test         # Unit tests (financial math, roles, API URL resolution, invoice cache)
npm run lint     # ESLint checks
npm run build    # Production Vite build (set VITE_API_URL in production environment)
```

---

## 🌐 Deployment (Vercel + Render)

### Backend on Render
- **Root Directory:** `backend`
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Environment Variables:** `NODE_ENV=production`, `MONGODB_URI` (MongoDB Atlas), `JWT_SECRET` (32+ random chars), `FRONTEND_URL` (your Vercel URL), `BCRYPT_ROUNDS=10`
- **Health Check Path:** `/health`

### Frontend on Vercel
- **Root Directory:** `frontend`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Environment Variables:** `VITE_API_URL=https://<your-render-service>.onrender.com/api`
- **SPA Routing:** [`frontend/vercel.json`](frontend/vercel.json) rewrites all routes to `/index.html` so page refreshes do not 404.

---

## 👥 Role Permissions

- **CEO:** Full access including product `costPrice`, sale/report `profit`, Profit & Loss statements, user management (`register`, edit, activate/deactivate, reset password, delete), activity/login logs, and product/invoice deletion.
- **Manager:** POS checkout, sales history (own sales, no profit/cost), product catalog & stock adjustments (no `costPrice` visibility or modification), credit invoices & partial payment recording, daily/monthly revenue summaries (no cost/profit).
