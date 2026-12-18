# GST Recon Pro — Developer, Database & Desktop Packaging Guide

## 1. Architecture
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 + Recharts + Zustand + Lucide Icons.
- **Backend**: Express + Node.js (`server.ts`) serving both REST APIs (`/api/*`) and compiled Vite SPA.
- **Database**: Local SQLite (`better-sqlite3`, WAL mode, foreign keys enabled, integer paise monetary storage).
- **Spreadsheet & PDF Engines**: `xlsx` (SheetJS), `exceljs` (formatted Excel exports), `pdfkit` (paginated landscape PDF reports).
- **Desktop Wrapper**: Electron (`electron/main.cjs`, `electron/preload.cjs`, `electron-builder.json`).

## 2. Running Locally
```bash
npm install
npm run dev      # Starts Express + Vite + SQLite on http://localhost:3000
npm test         # Runs unit & SQLite integration tests via node:test
npm run lint     # TypeScript typecheck
npm run build    # Builds production frontend into dist/
```

## 3. Desktop Packaging (Windows Installer & macOS Package)
Install Electron and Electron Builder as dev dependencies on your build machine:
```bash
npm install -D electron electron-builder
npm run build
npx electron-builder --config electron-builder.json --win   # Outputs Windows NSIS .exe installer in release/
npx electron-builder --config electron-builder.json --mac   # Outputs macOS .dmg / .zip package in release/
```

## 4. Backup & Restore Instructions
- Live SQLite database path: `./data/gst_recon.db` (or `<userData>/gst-recon-data/gst_recon.db` in Electron).
- Backups are stored in `./data/backups/` using SQLite online `.backup()` API and verified immediately with `PRAGMA integrity_check`.
- To restore: Open **Settings & Backup → Backup & Restore**, select a verified snapshot (or upload a `.db` file), and confirm overwrite in the confirmation dialog.
