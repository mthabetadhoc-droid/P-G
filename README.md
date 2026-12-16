# ADHOC × P&G Egypt — 2026 Out-of-Stock (Unavailable%) Live Portal

Full-stack, secure **Geo-Marketing & Retail Audit Portal** for **Procter & Gamble Egypt (2026 Portfolio — Excl. Oral & Hair Care)** powered by **Neon PostgreSQL** and **Vercel Serverless Functions**.

## Architecture
- **Frontend (`public/index.html`)**: 3D P&G Brand Orbit Login + Hyperspace Portal Intro, Interactive Esri ArcGIS Store Map with 8-Brand Executive Popup Cards & Auto-Focus Branch Navigation, Brand-Stacked Customers Chart, 7 Category Radial Gauges, Official P&G Egypt Brand Gallery, Executive Insights, Supply-Priority Recommendations, Full SKU Matrix, Bilingual EN/AR RTL, Dark/Light Mode, Styled Excel & AR/EN Recommendations Exports, and Admin Daily Excel Import — **zero hardcoded passwords and zero embedded raw audit data**.
- **Backend API (`api/`)**:
  - `POST /api/login` — Authenticates against `portal_users` in Neon PostgreSQL (`scrypt` salted hashes) and sets an `HttpOnly`, `SameSite=Lax`, HMAC-SHA256 signed session cookie (`adhoc_pg_session`).
  - `POST /api/logout` — Clears session cookie.
  - `GET /api/me` — Validates active session cookie.
  - `GET /api/days` — Authenticated endpoint returning master stores (with GPS), SKU list, and all live daily datasets from Neon `pg_audit_days`.
  - `POST /api/days` — **Admin-only** endpoint to upload/update daily Repzo Excel data and master Route Plan / SKU List directly into Neon PostgreSQL (syncs live to all users immediately).
  - `DELETE /api/days?date=YYYY-MM-DD` — **Admin-only** endpoint to delete an uploaded day from Neon.
  - `GET /api/health` — Checks Neon PostgreSQL connectivity and row counts.
- **Database (`db/schema.sql` + `data/seed-base-data.json`)**: Auto-initializes tables, salted hashed default accounts (`admin` / `pg`), master stores/SKUs, and all 12 baseline days (`01–12 Dec 2026`) in Neon on the very first request.

---

## Step-by-Step Deployment Guide (Neon → GitHub → Vercel)

### Step 1: Create Free PostgreSQL Database on Neon
1. Sign in to [console.neon.tech](https://console.neon.tech) and click **New Project**.
2. Name it `adhoc-pg-2026`, choose the closest region (e.g., Europe / Frankfurt), and click **Create Project**.
3. Copy your **Connection String** (`postgresql://neondb_owner:...@ep-...neon.tech/neondb?sslmode=require`).

### Step 2: Push This Folder to GitHub (Private Repo Recommended!)
1. Create a **Private** repository on GitHub (e.g., `adhoc-pg-portal`).
2. Upload/push all contents of this folder (`api/`, `data/`, `db/`, `public/`, `package.json`, `vercel.json`, `README.md`, `.gitignore`, `.env.example`) directly to the **root** of the repository.

### Step 3: Deploy on Vercel
1. Go to [vercel.com](https://vercel.com) → **Add New… → Project** → Import your GitHub repository.
2. Under **Environment Variables**, add:
   - `DATABASE_URL` = *(paste your Neon Connection String)*
   - `AUTH_SECRET` = *(any random 32+ character string, e.g. `adhoc_pg_2026_super_secret_key_8842`)*
3. Click **Deploy**!
4. Once deployed, visit `https://<your-app>.vercel.app/api/health` to confirm `{"ok":true,"database":"neon-postgresql","daysCount":12,"masterTables":2,"usersCount":2}`.
5. Open `https://<your-app>.vercel.app/` and sign in!

## Default Accounts (Seeded Automatically on First Boot)
- **Admin**: `admin` / `adhoc27` *(Full access + Live Data Import to Neon PostgreSQL)*
- **Client**: `pg` / `1234` *(View, Filter, Map, Ask AI, Excel Exports — Data Import tab hidden)*
