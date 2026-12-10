# ADR-0004 — Local-first storage with persistence and exportable backup

## Context
Financial data should not leave the phone in v1, and the app must work at the point of purchase without a connection. iOS can evict site data under storage pressure, and a lost phone would lose everything.

## Decision
- Data lives in **IndexedDB on the device**. The server only serves static files.
- On first run the app requests persistent storage (`navigator.storage.persist()`) and the app is used installed on the home screen (exempt from the inactivity purge applied to normal Safari tabs).
- **Export/import a single JSON backup** from settings, with a visible "last backup" date and a reminder when it gets old.
- Cloud backup was later added by ADR-0005 (encrypted, device-side key); multi-device sync is still not planned.

## Consequences
- Privacy by construction: nothing sensitive crosses the network.
- Backup discipline falls on the user until sync exists; the reminder mitigates it.
- The import must validate the file and never silently overwrite existing data without confirmation.

## Alternatives considered
- Server-side database now: more moving parts and a privacy surface, not needed for v1.
- localStorage: too small and synchronous for this data.
