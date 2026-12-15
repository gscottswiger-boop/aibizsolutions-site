# aibizsolutions.io

Website of AI Business Solutions LLC. Static pages in `public/`, served by `server.js` (no dependencies), which also handles the contact form via Resend.

Env vars: `RESEND_API_KEY` (required), `CONTACT_TO` (default hello@aibizsolutions.io), `CONTACT_FROM`.

Run locally: `npm start`

`public/drone-drop.html` is the Drone Drop game at `/drone-drop`. It is deliberately unlinked: not in the nav or sitemap, and marked noindex. Add `?theme=halloween` (or `classic`, `newyear`, `valentine`, `stpatrick`, `easter`, `july4`, `thanksgiving`, `christmas`) to open a specific theme.
