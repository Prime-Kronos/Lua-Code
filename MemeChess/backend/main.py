import os
from pathlib import Path
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import create_engine, text

app = FastAPI(title="Shakhmaty Chingiskhana API", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
DATABASE_URL = os.getenv("DATABASE_URL")
if DATABASE_URL and DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+psycopg://", 1)
engine = create_engine(DATABASE_URL, pool_pre_ping=True) if DATABASE_URL else None
rooms = {}

@app.get("/api/health")
def health():
    db = "not_configured"
    if engine:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        db = "connected"
    return {"ok": True, "database": db, "app": "Шахматы Чингисхана"}

@app.get("/api/openings")
def get_openings():
    return [
        {"slug":"bongcloud","name":"Bongcloud","moves":["e4","e5","Ke2"],"verified":True},
        {"slug":"halloween-gambit","name":"Halloween Gambit","moves":["e4","e5","Nf3","Nc6","Nc3","Nf6","Nxe5"],"verified":True},
        {"slug":"icbm-gambit","name":"ICBM Gambit","moves":[],"verified":False},
        {"slug":"the-cow","name":"The Cow","moves":[],"verified":False},
        {"slug":"sodium-attack","name":"Sodium Attack","moves":["Na3"],"verified":True}
    ]

@app.websocket("/ws/{room_id}")
async def websocket_room(ws: WebSocket, room_id: str):
    await ws.accept()
    rooms.setdefault(room_id, set()).add(ws)
    try:
        while True:
            message = await ws.receive_text()
            for peer in list(rooms.get(room_id, set())):
                if peer is not ws:
                    await peer.send_text(message)
    except WebSocketDisconnect:
        rooms.get(room_id, set()).discard(ws)

web_dir = Path(__file__).resolve().parents[1] / "dist"
if web_dir.exists():
    app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")
