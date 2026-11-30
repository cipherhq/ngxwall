# Isolated refresh browser acceptance

`npm run test:browser` runs only in CI, after the existing quality checks. It creates a temporary Next production app from the current candidate's real refresh provider, Screener, AppShell, layouts, boundaries and supporting components. The generator hashes every copied source; the manifest is printed in the job log. It removes only the external Google Fonts import from copied CSS.

The `.txt` files become explicit dummy auth, calendar, queries and local diagnostics inside that temporary app. They are never routes or authentication modes in the shipped app. The fixture inherits no production secrets, binds to loopback, disables telemetry and rejects external browser traffic. No Supabase, NGX, LLM or other production operation is called.

Chromium exercises real Next production RSC reads and React lifecycle behavior: applied GET filters and disclosure; blurred dirty forms and the real priority timer; navigation during a delayed read and subsequent refresh; an actual fixture server action pending; failed reads, retained last-success timestamps and backoff recovery. No router or coordinator is substituted. Local coordinator unit tests separately cover clock cadence and visibility.

The existing standard public-repository runner installs the pinned official Playwright browser. Failures block quality; there are no artifact uploads or extra services. Child processes, browser contexts and the temporary fixture are cleaned up. Local verification is limited to generator tests, syntax, lint and generated TypeScript checks; a browser pass is claimed only after the native CI run passes on the candidate head.
