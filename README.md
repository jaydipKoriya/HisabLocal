# LedgerLocal — Privacy-First AI Personal Expense Tracker PWA

A zero-budget, local-first personal expense tracker built with **React + TypeScript + Vite**, **IndexedDB (Dexie.js)**, a **deterministic transaction-processing engine**, and optional on-device **WebLLM (`Qwen2.5-0.5B-Instruct-q4f16_1-MLC`) via WebGPU**.

## Core Architecture

- **Zero backend / zero cloud**: No server, no external financial APIs, no transaction uploads.
- **Integer-paise arithmetic**: Every monetary amount is stored and calculated in integer paise (`₹1,200.50` = `120050`) to eliminate floating-point rounding errors.
- **Rules first, LLM second**:
  1. **Stage 1**: Deterministic merchant rules (`exact`, `regex`, `contains`) + user-learned rules.
  2. **Stage 2**: MCC (Merchant Category Code) matching when available.
  3. **Stage 3**: On-device WebLLM (`Qwen2.5-0.5B-Instruct-q4f16_1-MLC`, context `2048`, max output `150` tokens, temperature `0.1`, `1–5` transactions per request, JSON-only + Zod validation) only for uncertain transactions.
  4. **Stage 4**: Marked `Other` / `Needs Review` so user corrections become deterministic rules.
- **Financial correctness**:
  - Account-scoped transaction fingerprint deduplication (supports overlapping statements & same-day duplicate override).
  - Own-account transfer, credit card bill settlement, and ATM cash withdrawal detection.
  - Refund pairing that nets refunds against category spending instead of inflating income.
  - Deterministic TypeScript query engine for the AI Financial Assistant (the LLM never accesses raw IndexedDB or computes totals).
- **Security & Backup**:
  - Masked account last-4 digits only.
  - `navigator.storage.persist()` support.
  - Password-protected AES-GCM (256-bit, PBKDF2-SHA256) encrypted export/restore via Web Crypto API.

## Development & Testing

```bash
npm install
npm run dev      # Start Vite dev server
npm test         # Run Vitest unit & integration suite
npm run build    # Type-check and build production PWA bundle
```
