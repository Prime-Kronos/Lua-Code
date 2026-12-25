from __future__ import annotations

import asyncio
import ipaddress
import socket
from dataclasses import dataclass
from typing import Any
from urllib.parse import urljoin, urlsplit, urlunsplit

import aiohttp
from aiohttp.abc import AbstractResolver
from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

MAX_HOPS = 8
MAX_BODY = 48 * 1024
TIMEOUT_SECONDS = 8
REDIRECTS = {301, 302, 303, 307, 308}
CHALLENGE_MARKERS = (
    "cf-chl-", "cloudflare", "just a moment", "verify you are human",
    "captcha", "g-recaptcha", "hcaptcha", "challenge-platform",
    "javascript challenge", "enable javascript and cookies",
)

app = FastAPI(title="LinkShield", version="1.0.0")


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
        ipaddress.ip_address(host)
    except ValueError:
        try:
            host = host.encode("idna").decode("ascii").lower()
        except UnicodeError:
            raise ValueError("Invalid internationalized hostname.")
    netloc = f"[{host}]" if ":" in host else host
    if port:
        netloc += f":{port}"
    return urlunsplit((parts.scheme.lower(), netloc, parts.path or "/", parts.query, ""))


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
            {"hostname": host, "host": addr, "port": port, "family": socket.AF_INET6 if ":" in addr else socket.AF_INET,
             "proto": 0, "flags": socket.AI_NUMERICHOST}
            for addr in addresses
        ]

    async def close(self):
        return None


def challenge_detected(headers: Any, sample: bytes) -> bool:
    server = str(headers.get("Server", "")).lower()
    text = sample.decode("utf-8", errors="ignore").lower()
    return "cloudflare" in server or any(marker in text for marker in CHALLENGE_MARKERS)


async def inspect_chain(start_url: str) -> dict[str, Any]:
    current = normalize_url(start_url)
    chain: list[dict[str, Any]] = []
    resolver = PublicOnlyResolver()
    timeout = aiohttp.ClientTimeout(total=TIMEOUT_SECONDS, connect=4, sock_read=4)
    connector = aiohttp.TCPConnector(resolver=resolver, use_dns_cache=False, force_close=True)
    headers = {
        "User-Agent": "LinkShield/1.0 (+defensive URL inspection)",
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.2",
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
                try:
                    # Resolve and validate before making each request; the connector resolver
                    # repeats this check at connection time to reduce DNS-rebinding risk.
                    await resolver.resolve(host, parts.port or (443 if parts.scheme == "https" else 80))
                    async with session.get(current, allow_redirects=False, ssl=True) as response:
                        sample = await response.content.read(MAX_BODY)
                        item = {
                            "url": current,
                            "status": response.status,
                            "host": host,
                        }
                        chain.append(item)
                        if challenge_detected(response.headers, sample):
                            return {
                                "status": "verification_required",
                                "final_url": current,
                                "chain": chain,
                                "message": "A Cloudflare, CAPTCHA, or JavaScript challenge was detected. LinkShield does not bypass human verification.",
                                "challenge_detected": True,
                            }
                        if response.status in REDIRECTS:
                            location = response.headers.get("Location")
                            if not location:
                                break
                            if hop >= MAX_HOPS:
                                return {"status": "limit_reached", "final_url": current, "chain": chain,
                                        "message": "The redirect limit was reached.", "challenge_detected": False}
                            current = normalize_url(urljoin(current, location))
                            continue
                        break
                except (aiohttp.ClientError, asyncio.TimeoutError, OSError, ValueError) as exc:
                    return {
                        "status": "could_not_complete",
                        "final_url": current,
                        "chain": chain,
                        "message": str(exc)[:240] or "The destination could not be checked.",
                        "challenge_detected": False,
                    }
    finally:
        await resolver.close()

    return {
        "status": "resolved",
        "final_url": current,
        "chain": chain,
        "message": "Redirect inspection completed. This is not a guarantee that the destination is safe.",
        "challenge_detected": False,
    }


@app.get("/api/health")
async def health():
    return {"ok": True, "service": "LinkShield", "version": "1.0.0"}


@app.post("/api/inspect")
async def inspect(request: InspectRequest):
    try:
        url = normalize_url(request.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return await inspect_chain(url)


@app.get("/", response_class=HTMLResponse)
async def home():
    from pathlib import Path
    return (Path(__file__).parent / "static" / "index.html").read_text(encoding="utf-8")


app.mount("/static", StaticFiles(directory="static"), name="static")
