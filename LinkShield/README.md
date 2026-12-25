# LinkShield

A defensive URL inspection web app. It follows ordinary HTTP/HTTPS redirects and reports the final destination without executing page scripts or bypassing human-verification challenges.

## Features

- Responsive Russian-language interface.
- Manual redirect handling (301, 302, 303, 307, 308), with an 8-hop limit.
- Request and response time limits; only a small response sample is read.
- Cloudflare/CAPTCHA/JavaScript challenge detection with an explicit human-verification notice.
- SSRF protections: HTTP/HTTPS only, standard web ports only, reject embedded credentials, block non-public IPs, validate DNS at connection time, and re-check every redirect target.
- Health endpoint at `/api/health`; inspection endpoint at `POST /api/inspect`.

## Run locally

Python 3.11+ is recommended.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --reload
```

Open http://127.0.0.1:8000.

## Deploy on Render

This folder includes `render.yaml`. In Render, create a Blueprint from the parent GitHub repository and select the `LinkShield` root directory/service defined by the Blueprint. The service uses the free plan by default and exposes `/api/health` as its health check.

## API

```http
POST /api/inspect
Content-Type: application/json

{"url":"https://example.com"}
```

The response includes a status, final URL, redirect chain, and an explanatory message.

## Safety limits

LinkShield is a redirect inspector, not an antivirus or reputation database. A completed inspection does not prove that a destination is safe. Challenge pages are detected, not solved. The tool does not click links on behalf of users, submit forms, run JavaScript, download full pages, or follow non-HTTP protocols.
