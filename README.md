# Lumet

A personal-finance PWA, built for the way I actually track money: every movement shows the **running balance** right after it. It also does a **cuadre** (reconciliation against the bank's real balance), credit-card statement periods with interest-free installments, money owed to you, upcoming expected expenses and a monthly Excel export. Spanish UI, light and minimal, installed on an iPhone home screen.

## How it works

- **Local-first.** Data lives in IndexedDB on the device and the app works offline. The server only serves static files.
- **Encrypted cloud backup.** The backup is encrypted on the device (PBKDF2 + AES-GCM, WebCrypto) before it is uploaded to Supabase, so the server only stores ciphertext. Row level security keeps each user's row private; only the public *publishable* key is in the code.
- **Exact money.** Amounts are integer centavos, never floats, so balances always add up.
- **Derived balances.** Balances are computed from the movements, never stored, so editing an old movement fixes every later balance.
- Stack: TypeScript + Vite, no framework and no backend of its own; tests with Vitest plus browser checks.

The design decisions are written up in [`docs/adr/`](docs/adr/).

## Run and test

```bash
pnpm install
pnpm dev         # local dev server
pnpm test        # unit tests (vitest)
pnpm typecheck
pnpm build       # static files in dist/
```
