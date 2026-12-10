# ADR-0005 — Encrypted cloud backup (supersedes the "nothing leaves the phone" part of ADR-0004)

## Context
ADR-0004 kept all data on the device and deferred any cloud copy. Losing everything is not acceptable if the phone is lost or replaced, and a manual JSON file depends on remembering to make it.

## Decision
- The app uploads a **single encrypted backup** to a Supabase project (free plan) after changes. One row per user, protected by row level security on `user_id`.
- **Encryption happens on the device** before upload: PBKDF2-SHA256 (250,000 iterations) derives an AES-GCM 256 key from a passphrase only the user knows. The server only ever stores ciphertext.
- No new dependency: Supabase Auth and PostgREST are called with `fetch`; crypto is WebCrypto.
- Credentials (email session token, passphrase) live in `localStorage` of the device, never in IndexedDB, so they can never end up inside an exported backup.
- This is a backup, **not multi-device sync**: last write wins, one phone at a time. Connecting a device that finds an existing cloud backup never overwrites it without an explicit choice.
- Only the Supabase *publishable* key is in the code (designed to be public; access depends on Auth + RLS). Never a `service_role` key.

## Consequences
- A lost passphrase makes the cloud backup unreadable; the UI says so before activating.
- Free plan: the project pauses after a week without use; daily use avoids it, and a failed upload is shown in Settings and Home.
- The manual JSON export stays as a second, independent copy.

## Later additions
- **Forgotten passphrase.** A backup encrypted with a lost passphrase can never be read again. The connect panel then offers to replace the cloud copy with a new phrase, behind a destructive confirmation, and only from a device that holds movements, so the replacement can never leave nothing readable anywhere. Signing in is still required.
- **Disconnecting deletes the stored passphrase** on that device, so an old install that is still connected may be the only place the original phrase lives.
- **View-only devices.** "Conectar solo para consultar" never uploads, pulls the latest copy on start, on return and on demand, and refuses every data change in one place (`data/readonly.ts`). On devices with a mouse or trackpad it is the default, so a computer cannot overwrite the phone's newer data by accident.
- **Restart after connecting.** After signing in, the app saves, leaves a notice and restarts itself instead of removing the sign-in form in place, which froze some browsers.
- **Keep-alive.** A free Supabase project pauses after a week without use; a daily read keeps it awake.
