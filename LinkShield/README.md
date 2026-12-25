# LinkShield

A defensive URL inspection tool that resolves ordinary HTTP/HTTPS redirects and reports the final destination with safety signals.

## Scope

- Accept only `http` and `https` URLs.
- Resolve standard redirect chains with strict hop and timeout limits.
- Detect Cloudflare, CAPTCHA, and JavaScript challenge pages and report that human verification is required; do not bypass them.
- Show the final URL and explain any checks that could not be completed.
- Apply SSRF protections: reject loopback, private, link-local, and reserved IP ranges; validate DNS results at every hop; re-check redirect destinations.
- Never execute downloaded page scripts or automatically submit forms.

## Planned structure

- `backend/` — Python + FastAPI URL inspection API.
- `frontend/` — lightweight web interface.
- `tests/` — redirect, URL validation, and SSRF protection tests.

## Status

Workspace initialized. Implementation has not yet been added.
