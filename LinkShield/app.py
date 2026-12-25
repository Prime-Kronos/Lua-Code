from __future__ import annotations

import asyncio
import ipaddress
import socket
import re
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin, urlsplit, urlunsplit

import aiohttp
from aiohttp.abc import AbstractResolver
from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

MAX_HOPS = 10
MAX_BODY = 48 * 1024
TIMEOUT_SECONDS = 8
REDIRECTS = {301, 302, 303, 307, 308}
CHALLENGE_MARKERS = (
    "cf-chl-", "just a moment", "verify you are human",
    "g-recaptcha", "hcaptcha", "challenge-platform",
    "javascript challenge", "enable javascript and cookies",
)

# Recognition is informational: it does not imply that ad walls, tasks,
# subscriptions, CAPTCHA, or other access controls are bypassed.
PROVIDERS = {
    "bit.ly": ("Bitly", "shortener", "http_redirects"),
    "tinyurl.com": ("TinyURL", "shortener", "http_redirects"),
    "t.co": ("X / Twitter", "shortener", "http_redirects"),
    "is.gd": ("is.gd", "shortener", "http_redirects"),
    "v.gd": ("v.gd", "shortener", "http_redirects"),
    "cutt.ly": ("Cuttly", "shortener", "http_redirects"),
    "rebrand.ly": ("Rebrandly", "shortener", "http_redirects"),
    "shorturl.at": ("ShortURL", "shortener", "http_redirects"),
    "rb.gy": ("Rebrandly", "shortener", "http_redirects"),
    "linkvertise.com": ("Linkvertise", "ad-supported link", "limited"),
    "loot-link.com": ("Lootlinks", "ad-supported link", "limited"),
    "lootlinks.co": ("Lootlinks", "ad-supported link", "limited"),
    "lootlabs.gg": ("LootLabs", "ad-supported link", "limited"),
    "work.ink": ("Work.ink", "ad-supported link", "limited"),
    "ouo.io": ("Ouo.io", "ad-supported link", "limited"),
    "exe.io": ("Exe.io", "ad-supported link", "limited"),
    "adfoc.us": ("AdFoc.us", "ad-supported link", "limited"),
    "shrinkme.io": ("ShrinkMe", "ad-supported link", "limited"),
}

app = FastAPI(title="Bypass Link Intelligence API", version="3.0.0", description="Defensive URL inspection and redirect analysis.")


class InspectRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)


def normalize_url(raw: str) -> str:
    raw = raw.strip()
    if not raw:
        raise ValueError("Enter a URL.")
    if "://" not in raw:
        raw = "https://" + raw
    parts = urlsplit(raw)
    if parts.scheme.lower() not in {"http", "https"}:
        raise ValueError("Only HTTP and HTTPS links are supported.")
    if not parts.hostname:
        raise ValueError("The URL has no hostname.")
    if parts.username is not None or parts.password is not None:
        raise ValueError("Links containing embedded credentials are blocked.")
    try:
        port = parts.port
    except ValueError:
        raise ValueError("The URL contains an invalid port.")
    if port not in (None, 80, 443):
        raise ValueError("Only standard web ports 80 and 443 are allowed.")
    host = parts.hostname.rstrip(".")
    if not host or "%" in host:
        raise ValueError("Invalid hostname.")
    try:
        parsed_ip = ipaddress.ip_address(host)
    except ValueError:
        try:
            host = host.encode("idna").decode("ascii").lower()
        except UnicodeError:
            raise ValueError("Invalid internationalized hostname.")
    else:
        if not parsed_ip.is_global:
            raise ValueError("Non-public IP addresses are blocked.")
    netloc = f"[{host}]" if ":" in host else host
    if port:
        netloc += f":{port}"
    return urlunsplit((parts.scheme.lower(), netloc, parts.path or "/", parts.query, ""))


def provider_for_host(host: str) -> dict[str, str] | None:
    host = host.lower().rstrip(".")
    for domain, details in PROVIDERS.items():
        if host == domain or host.endswith("." + domain):
            name, category, mode = details
            return {"name": name, "category": category, "mode": mode}
    return None


def is_public_ip(value: str) -> bool:
    ip = ipaddress.ip_address(value.split("%")[0])
    return ip.is_global and not (
        ip.is_private or ip.is_loopback or ip.is_link_local or
        ip.is_multicast or ip.is_reserved or ip.is_unspecified
    )


class PublicOnlyResolver(AbstractResolver):
    async def resolve(self, host: str, port: int = 0, family: int = socket.AF_UNSPEC):
        try:
            literal = ipaddress.ip_address(host)
            addresses = [str(literal)]
        except ValueError:
            loop = asyncio.get_running_loop()
            records = await loop.getaddrinfo(host, port, family=family, type=socket.SOCK_STREAM)
            addresses = list({record[4][0] for record in records})
        if not addresses or any(not is_public_ip(addr) for addr in addresses):
            raise OSError("Blocked: hostname resolves to a non-public IP address.")
        return [
            {"hostname": host, "host": addr, "port": port,
             "family": socket.AF_INET6 if ":" in addr else socket.AF_INET,
             "proto": 0, "flags": socket.AI_NUMERICHOST}
            for addr in addresses
        ]

    async def close(self):
        return None


def challenge_detected(headers: Any, sample: bytes) -> bool:
    text = sample.decode("utf-8", errors="ignore").lower()
    challenge_header = str(headers.get("cf-mitigated", "")).lower() == "challenge"
    return challenge_header or any(marker in text for marker in CHALLENGE_MARKERS)


class MetaRefreshParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.target: str | None = None

    def handle_starttag(self, tag: str, attrs):
        if tag.lower() != "meta" or self.target:
            return
        values = {str(k).lower(): (v or "") for k, v in attrs}
        if values.get("http-equiv", "").strip().lower() != "refresh":
            return
        content = values.get("content", "")
        match = re.match(r"\\s*([0-9]+(?:\\.[0-9]+)?)\\s*;\\s*url\\s*=\\s*['\\\"]?([^'\\\"]+)['\\\"]?\\s*$", content, re.I)
        if match and float(match.group(1)) <= 5:
            self.target = match.group(2).strip()


def refresh_target(headers: Any, sample: bytes) -> str | None:
    header = headers.get("Refresh")
    if header:
        match = re.match(r"\\s*([0-9]+(?:\\.[0-9]+)?)\\s*;\\s*url\\s*=\\s*['\\\"]?([^'\\\"]+)['\\\"]?\\s*$", str(header), re.I)
        if match and float(match.group(1)) <= 5:
            return match.group(2).strip()
    parser = MetaRefreshParser()
    try:
        parser.feed(sample.decode("utf-8", errors="ignore"))
    except Exception:
        return None
    return parser.target


async def inspect_chain(start_url: str) -> dict[str, Any]:
    current = normalize_url(start_url)
    first_host = urlsplit(current).hostname or ""
    detected_provider = provider_for_host(first_host)
    chain: list[dict[str, Any]] = []
    resolver = PublicOnlyResolver()
    timeout = aiohttp.ClientTimeout(total=TIMEOUT_SECONDS, connect=4, sock_read=4)
    connector = aiohttp.TCPConnector(resolver=resolver, use_dns_cache=False, force_close=True)
    headers = {
        "User-Agent": "BypassLink/2.0 (+defensive link inspection)",
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.2",
        "Accept-Encoding": "identity",
        "Range": f"bytes=0-{MAX_BODY - 1}",
    }
    try:
        async with aiohttp.ClientSession(
            connector=connector, timeout=timeout, headers=headers,
            trust_env=False, auto_decompress=False,
        ) as session:
            for hop in range(MAX_HOPS + 1):
                parts = urlsplit(current)
                host = parts.hostname or ""
                if detected_provider is None:
                    detected_provider = provider_for_host(host)
                try:
                    await resolver.resolve(host, parts.port or (443 if parts.scheme == "https" else 80))
                    async with session.get(current, allow_redirects=False, ssl=True) as response:
                        sample = await response.content.read(MAX_BODY)
                        chain.append({"url": current, "status": response.status, "host": host})
                        page_text = sample.decode("utf-8", errors="ignore").lower()
                        task_gate_markers = (
                            "complete tasks to continue", "claim reward",
                            "confirm you are human", "redeem your code",
                            "use unlockr", "mission complete",
                        )
                        if challenge_detected(response.headers, sample):
                            return {
                                "status": "verification_required", "final_url": None,
                                "chain": chain, "provider": detected_provider,
                                "message": "The page requires human verification or JavaScript. This tool does not solve CAPTCHA, skip required tasks, or bypass access controls.",
                                "challenge_detected": True,
                            }
                        if any(marker in page_text for marker in task_gate_markers):
                            return {
                                "status": "access_gate_required", "final_url": None,
                                "chain": chain, "provider": detected_provider,
                                "message": "This LootLabs page requires its stated tasks or code before releasing the destination. LinkShield can identify this gate but cannot skip required tasks or human verification.",
                                "challenge_detected": False,
                            }
                        location = response.headers.get("Location") if response.status in REDIRECTS else None
                        refresh = refresh_target(response.headers, sample) if response.status < 400 else None
                        next_target = location or refresh
                        if next_target:
                            if hop >= MAX_HOPS:
                                return {
                                    "status": "limit_reached", "final_url": None,
                                    "chain": chain, "provider": detected_provider,
                                    "message": "The redirect limit was reached.",
                                    "challenge_detected": False,
                                }
                            current = normalize_url(urljoin(current, next_target))
                            continue
                        break
                except (aiohttp.ClientError, asyncio.TimeoutError, OSError, ValueError) as exc:
                    return {
                        "status": "could_not_complete", "final_url": None,
                        "chain": chain, "provider": detected_provider,
                        "message": str(exc)[:240] or "The destination could not be checked.",
                        "challenge_detected": False,
                    }
    finally:
        await resolver.close()

    if detected_provider and detected_provider["mode"] in {"limited", "http_redirects"} and len(chain) == 1:
        return {
            "status": "destination_not_revealed", "final_url": None,
            "chain": chain, "provider": detected_provider,
            "message": f"{detected_provider['name']} did not disclose a destination through a normal HTTP or meta-refresh redirect. LinkShield will not skip tasks, ads, CAPTCHA, subscriptions, or JavaScript access gates.",
            "challenge_detected": False,
        }
    message = "Redirect chain resolved. Check the destination before opening it; this is not a malware scan."
    return {
        "status": "resolved", "final_url": current, "chain": chain,
        "provider": detected_provider, "message": message,
        "challenge_detected": False,
    }


def assess_risk(url: str, result: dict[str, Any]) -> dict[str, Any]:
    """Transparent heuristic indicators; never certify a URL as safe."""
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    score = 0
    reasons: list[str] = []
    if parts.scheme == "http":
        score += 18
        reasons.append("Соединение использует HTTP без шифрования.")
    if host.startswith("xn--") or ".xn--" in host:
        score += 18
        reasons.append("В домене обнаружен IDN/Punycode.")
    try:
        ipaddress.ip_address(host)
        score += 18
        reasons.append("В адресе используется IP вместо обычного домена.")
    except ValueError:
        pass
    if len(url) > 180:
        score += 8
        reasons.append("URL необычно длинный.")
    if len(parts.query) > 220:
        score += 6
        reasons.append("В URL много параметров или длинная строка данных.")
    provider = result.get("provider") or {}
    if provider.get("mode") == "limited":
        score += 12
        reasons.append("Ссылка ведёт через рекламный или task-gate сервис.")
    if result.get("status") in {"verification_required", "access_gate_required"}:
        score += 18
        reasons.append("Для продолжения требуется проверка или выполнение условий.")
    if result.get("status") == "could_not_complete":
        score += 8
        reasons.append("Не удалось полностью проверить цепочку переходов.")
    score = min(score, 100)
    level = "high" if score >= 55 else "elevated" if score >= 30 else "low_signal"
    if not reasons:
        reasons.append("Простые эвристические индикаторы не обнаружены; это не подтверждает безопасность.")
    return {"score": score, "level": level, "reasons": reasons,
            "disclaimer": "Эвристическая оценка, не антивирусная проверка и не гарантия безопасности."}


@app.get("/api/health")
async def health():
    return {"ok": True, "service": "Bypass Link Intelligence", "version": "3.0.0"}


@app.get("/api/providers")
async def providers():
    return {
        "providers": [
            {"domain": domain, "name": name, "category": category, "mode": mode}
            for domain, (name, category, mode) in PROVIDERS.items()
        ],
        "note": "Provider recognition is informational. Only ordinary HTTP redirects are followed.",
    }


@app.post("/api/inspect")
async def inspect(request: InspectRequest):
    try:
        url = normalize_url(request.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    result = await inspect_chain(url)
    result["risk"] = assess_risk(url, result)
    return result


@app.get("/", response_class=HTMLResponse)
async def home():
    from pathlib import Path
    return (Path(__file__).parent / "static" / "index.html").read_text(encoding="utf-8")


app.mount("/static", StaticFiles(directory="static"), name="static")
