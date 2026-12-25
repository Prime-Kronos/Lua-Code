# Bypass Link — Link Intelligence

A defensive URL inspection service. It identifies selected short-link and ad-supported providers, follows ordinary HTTP redirects, visualizes the redirect chain, and reports heuristic risk indicators.

## Product features

- Responsive dark intelligence interface with scanner and local scan history.
- Provider recognition for Bitly, TinyURL, t.co, Cuttly, Rebrandly, is.gd, v.gd and selected ad-supported providers.
- Manual handling of HTTP redirects (301, 302, 303, 307, 308), up to 10 hops.
- Heuristic risk indicators with explanatory reasons. A low score is not a safety certification.
- Client-side history stored in the current browser only; no account or server-side history.
- FastAPI developer documentation at `/docs`.
- Health endpoint `/api/health`, provider list `/api/providers`, inspection endpoint `POST /api/inspect`.

## Security

- HTTP/HTTPS only; standard web ports only; embedded credentials rejected.
- Literal non-public IPs blocked; DNS is validated and every redirect target is revalidated.
- `trust_env=False`, bounded response sample and timeouts.
- Does not execute destination JavaScript or submit forms.
- Does not solve CAPTCHA, bypass Cloudflare challenges, skip required ads/tasks/subscriptions, defeat paid access restrictions, or bypass access controls.

## Risk score limitations

The score is a transparent heuristic based on URL and inspection signals (for example plain HTTP, IDN/Punycode, long URLs, ad/task gates, or incomplete inspection). It is not a malware scan, threat-intelligence verdict, or guarantee that a destination is safe. A low score means only that these limited signals were not observed.

## Run locally

Python 3.11+ is recommended.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --reload
```

Open http://127.0.0.1:8000. API docs: http://127.0.0.1:8000/docs.

## API

```http
POST /api/inspect
Content-Type: application/json

{"url":"https://example.com"}
```

The JSON response includes status, provider, final URL, redirect chain, explanatory message, and a `risk` object containing `score`, `level`, `reasons`, and disclaimer.

```http
GET /api/providers
GET /api/health
```
