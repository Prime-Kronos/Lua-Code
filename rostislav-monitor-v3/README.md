# ROSTISLAV MONITOR V3

A small telemetry API and dashboard for monitoring **your own Roblox experience**.

## Render deployment

Create a Python Web Service from this repository:
- Root Directory: `rostislav-monitor-v3`
- Build: `pip install -r requirements.txt`
- Start: `uvicorn app:app --host 0.0.0.0 --port $PORT`
- Health check: `/healthz`
- Plan: Free (subject to Render free-tier limits)

Set these environment variables in Render:
- `ROSTISLAV_INGEST_KEY`: long random secret used only by the Roblox server script.
- `ROSTISLAV_ADMIN_KEY`: a different long random secret used to open the dashboard.

Dashboard: service root URL. API health: `/healthz`.

## Roblox setup

1. Enable **Allow HTTP Requests** in Roblox Game Settings > Security.
2. Put `RobloxMonitor.server.lua` in `ServerScriptService`.
3. Replace the endpoint with your Render URL and set the ingest key to match Render.
4. Never use the admin key in Roblox.

## Endpoints

- `GET /healthz` public health check.
- `POST /api/ingest` protected server telemetry ingestion.
- `GET /api/snapshot` protected dashboard data.

## Current scope and limitations

This version records server heartbeats and player join/leave events. It does not inspect clients, exploit other experiences, or magically capture all RemoteEvent traffic. Add explicit server-side validation/event logging in your own RemoteEvent handlers for additional security telemetry.

Data is held in process memory and is cleared on restart/redeploy. This starter does not include persistent database storage. The dashboard polls every five seconds.
