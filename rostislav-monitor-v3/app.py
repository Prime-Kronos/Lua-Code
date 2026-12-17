import os, time, secrets
from collections import deque, Counter
from datetime import datetime, timezone
from typing import Any
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

app = FastAPI(title="ROSTISLAV MONITOR V3", version="3.0.0")
events = deque(maxlen=1500)
stats = Counter()
started = time.time()

INGEST_KEY = os.getenv("ROSTISLAV_INGEST_KEY", "")
ADMIN_KEY = os.getenv("ROSTISLAV_ADMIN_KEY", "")

class Telemetry(BaseModel):
    game: str = Field(default="Roblox Experience", max_length=80)
    place_id: str = Field(default="", max_length=40)
    job_id: str = Field(default="", max_length=100)
    event: str = Field(default="heartbeat", max_length=40)
    player_count: int = Field(default=0, ge=0, le=1000)
    server_fps: float | None = Field(default=None, ge=0, le=1000)
    details: dict[str, Any] = Field(default_factory=dict)

def require_key(value: str | None, expected: str, label: str):
    if not expected:
        raise HTTPException(503, f"{label} is not configured on the server")
    if not value or not secrets.compare_digest(value, expected):
        raise HTTPException(401, "Invalid access key")

def bearer(auth: str | None) -> str | None:
    if not auth or not auth.lower().startswith("bearer "):
        return None
    return auth[7:].strip()

@app.get("/healthz")
def health():
    return {"ok": True, "service": "rostislav-monitor-v3"}

@app.post("/api/ingest")
def ingest(payload: Telemetry, authorization: str | None = Header(default=None)):
    require_key(bearer(authorization), INGEST_KEY, "ROSTISLAV_INGEST_KEY")
    item = payload.model_dump()
    item["received_at"] = datetime.now(timezone.utc).isoformat()
    events.appendleft(item)
    stats["events"] += 1
    stats[f"event:{payload.event}"] += 1
    stats["last_player_count"] = payload.player_count
    return {"accepted": True, "stored_in_memory": True}

@app.get("/api/snapshot")
def snapshot(authorization: str | None = Header(default=None)):
    require_key(bearer(authorization), ADMIN_KEY, "ROSTISLAV_ADMIN_KEY")
    return {
        "service": "ROSTISLAV MONITOR V3",
        "uptime_seconds": round(time.time() - started),
        "total_events": stats["events"],
        "last_player_count": stats.get("last_player_count", 0),
        "event_counts": {k[6:]: v for k, v in stats.items() if k.startswith("event:")},
        "events": list(events)[:100],
    }

@app.get("/", response_class=HTMLResponse)
def dashboard():
    return HTML
@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"error": exc.detail})

HTML = """<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ROSTISLAV MONITOR V3</title><style>
:root{color-scheme:dark;--bg:#090a12;--panel:#121522;--line:#252b40;--muted:#8991aa;--purple:#a78bfa;--cyan:#67e8f9}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 80% 0%,#28204b 0,transparent 40%),var(--bg);color:#f4f2ff;font:14px Inter,system-ui,sans-serif}
main{max-width:1200px;margin:auto;padding:28px 18px}.top{display:flex;justify-content:space-between;gap:15px;align-items:center;flex-wrap:wrap}
h1{font-size:24px;margin:0;letter-spacing:.08em}.sub{color:var(--muted);margin-top:7px}.pill{border:1px solid #36534e;color:#86efac;padding:7px 11px;border-radius:99px}
.panel,.metric{background:linear-gradient(145deg,#171a2a,#10131e);border:1px solid var(--line);border-radius:17px;padding:18px}
.auth{display:flex;gap:9px;margin:24px 0}.auth input{flex:1;min-width:0;background:#0b0e18;color:white;border:1px solid var(--line);border-radius:10px;padding:12px}
button{background:var(--purple);color:#171126;border:0;border-radius:10px;padding:11px 16px;font-weight:700;cursor:pointer}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.metric small{color:var(--muted)}.value{font-size:27px;font-weight:750;margin-top:9px}
h2{font-size:15px;margin:0 0 14px}.section{margin-top:16px}.tablewrap{overflow:auto}table{width:100%;border-collapse:collapse;min-width:650px}td,th{text-align:left;padding:11px;border-bottom:1px solid var(--line);font-size:12px}th{color:var(--muted)}
#status{color:var(--muted);margin:10px 0}.event{color:var(--cyan)}@media(max-width:750px){.grid{grid-template-columns:repeat(2,1fr)}main{padding:20px 12px}.auth{flex-direction:column}}
</style></head><body><main>
<div class="top"><div><h1>ROSTISLAV <span style="color:var(--purple)">MONITOR V3</span></h1><div class="sub">ROBLOX SERVER TELEMETRY · LIVE DASHBOARD</div></div><span class="pill" id="state">● DISCONNECTED</span></div>
<div class="auth"><input id="key" type="password" placeholder="Admin API key"><button onclick="connect()">CONNECT</button></div><div id="status">Введи ROSTISLAV_ADMIN_KEY из Render Environment.</div>
<div class="grid"><div class="metric"><small>EVENTS RECEIVED</small><div class="value" id="events">—</div></div><div class="metric"><small>PLAYERS ONLINE</small><div class="value" id="players">—</div></div><div class="metric"><small>SERVER UPTIME</small><div class="value" id="uptime">—</div></div><div class="metric"><small>EVENT TYPES</small><div class="value" id="types">—</div></div></div>
<div class="panel section"><h2>EVENT STREAM</h2><div class="tablewrap"><table><thead><tr><th>TIME</th><th>EVENT</th><th>GAME</th><th>PLAYERS</th><th>PLACE ID</th></tr></thead><tbody id="rows"><tr><td colspan="5">Нет данных</td></tr></tbody></table></div></div>
</main><script>
let timer=null;const $=id=>document.getElementById(id);
async function connect(){const k=$('key').value.trim();if(!k){$('status').textContent='Нужен admin key.';return}
sessionStorage.setItem('rm_admin',k);await refresh();if(timer)clearInterval(timer);timer=setInterval(refresh,5000)}
async function refresh(){const k=sessionStorage.getItem('rm_admin');if(!k)return;try{const r=await fetch('/api/snapshot',{headers:{Authorization:'Bearer '+k}});const d=await r.json();if(!r.ok)throw Error(d.error||'API error');
$('state').textContent='● CONNECTED';$('state').style.color='#86efac';$('status').textContent='Обновлено: '+new Date().toLocaleTimeString();
$('events').textContent=d.total_events;$('players').textContent=d.last_player_count;$('uptime').textContent=Math.floor(d.uptime_seconds/60)+'m';$('types').textContent=Object.keys(d.event_counts).length;
$('rows').innerHTML=d.events.map(e=>'<tr><td>'+new Date(e.received_at).toLocaleTimeString()+'</td><td class="event">'+esc(e.event)+'</td><td>'+esc(e.game)+'</td><td>'+e.player_count+'</td><td>'+esc(e.place_id)+'</td></tr>').join('')||'<tr><td colspan="5">Ожидание событий…</td></tr>';
}catch(e){$('state').textContent='● ERROR';$('state').style.color='#fca5a5';$('status').textContent=e.message}}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
$('key').value=sessionStorage.getItem('rm_admin')||'';
</script></body></html>"""
