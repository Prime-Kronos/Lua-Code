-- ROSTISLAV MONITOR V3 - server-side loader for your own Roblox experience
-- Run this from a Script in ServerScriptService, NOT a client executor.
-- Requirements: Game Settings > Security > Allow HTTP Requests enabled,
-- and ServerScriptService.LoadStringEnabled = true.
-- Review the remote source before running it. The remote monitor script still
-- needs your Render endpoint and private ingest key configured in its CONFIG.

loadstring(game:GetService("HttpService"):GetAsync(
    "https://raw.githubusercontent.com/Prime-Kronos/Lua-Code/main/rostislav-monitor-v3/RobloxMonitor.server.lua"
))()
