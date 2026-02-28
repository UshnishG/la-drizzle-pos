# LA DRIZZLE POS

A modern Point of Sale (POS) system built with React, Vite, Tailwind CSS, and shadcn/ui.

## Features
- **Kitchen Display System (KDS)** for real-time order tracking
- **Bar Display System** for dedicated drink order routing
- **Owner Dashboard** with live daily Z-reports and sales analytics
- **Cash Drawer (Till) Management** to track cash expectancies vs actual declarations
- **Item Variants** for different alcohol measures (30ml, 60ml, 90ml, Full Bottle)
- **Split Payments** support (Cash, Card, UPI)

## Tech Stack
- Frontend: React + TypeScript + Vite
- Styling: Tailwind CSS + shadcn/ui
- State Management: React Query / Zustand
- Database: Supabase

## Setup & Running Locally
1. Clone the repository
2. Run `npm install`
3. Connect your Supabase environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Run `npm run dev` to start the localhost server.
