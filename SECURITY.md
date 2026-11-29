# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **My Performance Sync**, please **do not** open a public GitHub issue.

Instead, please report it privately via **GitHub Security Advisories** (under the repository's *Security* tab → *Report a vulnerability*) or contact the repository maintainer (`@pfurtschellermoritz-web`) directly.

## Security Design Principles

- **No Hardcoded Credentials:** The Zepp OS watch app and App-Side Service never embed server URLs, sync tokens, or database keys in source code or build artifacts. Credentials are entered at runtime in the Zepp App settings and are never logged.
- **HTTPS-Only Uploads:** `app-side/index.js` strictly enforces `https://` backend URLs.
- **Constant-Time Token Verification:** `supabase/functions/sync-health-snapshot` validates `SYNC_API_TOKEN` using constant-time byte comparison and enforces a 256 KB payload limit.
- **Least-Privilege Database Access:** Clients (`authenticated`) receive read-only `SELECT` access scoped by Row Level Security (`auth.uid() = user_id`), while writes execute exclusively server-side via `service_role`.
