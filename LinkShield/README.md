# Bypass Link

A defensive link resolver. It identifies common short-link and ad-supported link providers, follows ordinary HTTP/HTTPS redirects, and reports the final destination.

## Features

- Russian-language responsive interface.
- Provider recognition for common shorteners (Bitly, TinyURL, t.co, Cuttly, Rebrandly, is.gd, v.gd) and selected ad-supported link services (Linkvertise, Lootlinks, LootLabs, Work.ink, Ouo.io, Exe.io, AdFoc.us, ShrinkMe).
- Manual redirect handling (301, 302, 303, 307, 308), with a 10-hop limit.
- Cloudflare/CAPTCHA/JavaScript challenge detection.
- SSRF protections: HTTP/HTTPS only, standard web ports only, reject embedded credentials, block non-public IPs, validate DNS at connection time, and re-check every redirect target.
- Health endpoint at `/api/health`, provider list at `/api/providers`, and inspection endpoint at `POST /api/inspect`.

## Important limitations

Provider recognition is not the same as a guaranteed bypass. The service follows ordinary HTTP redirects only. It does not solve CAPTCHA, bypass Cloudflare challenges, execute page JavaScript, skip required ads/tasks/subscriptions, defeat paid access restrictions, or submit forms. Some providers require those steps and will therefore stop at a verification page or intermediate URL.

## Run locally

Python 3.11+ is recommended.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --reload
```

Open http://127.0.0.1:8000.

## API

```http
POST /api/inspect
Content-Type: application/json

{"url":"https://example.com"}
```

The response includes a status, detected provider (if recognized), final URL, redirect chain, and an explanatory message.

```http
GET /api/providers
```

Returns the currently recognized provider list.
