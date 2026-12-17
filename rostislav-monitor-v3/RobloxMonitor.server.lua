-- ROSTISLAV MONITOR V3 - ServerScriptService
-- For your own Roblox experience. Enable HttpService in Game Settings.
-- Set the endpoint and a private ingest key matching Render's ROSTISLAV_INGEST_KEY.
-- Do not put the admin key in Roblox.

local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")

local CONFIG = {
    ENDPOINT = "https://YOUR-RENDER-SERVICE.onrender.com/api/ingest",
    INGEST_KEY = "PUT_YOUR_INGEST_KEY_HERE",
    GAME_NAME = "My Roblox Experience",
    INTERVAL = 20,
}

local function send(eventName, details)
    local payload = {
        game = CONFIG.GAME_NAME,
        place_id = tostring(game.PlaceId),
        job_id = game.JobId,
        event = eventName,
        player_count = #Players:GetPlayers(),
        details = details or {},
    }
    local ok, response = pcall(function()
        return HttpService:RequestAsync({
            Url = CONFIG.ENDPOINT,
            Method = "POST",
            Headers = {
                ["Content-Type"] = "application/json",
                ["Authorization"] = "Bearer " .. CONFIG.INGEST_KEY,
            },
            Body = HttpService:JSONEncode(payload),
        })
    end)
    if not ok then warn("[ROSTISLAV MONITOR] Request failed:", response)
    elseif not response.Success then warn("[ROSTISLAV MONITOR] API status:", response.StatusCode) end
end

Players.PlayerAdded:Connect(function(player)
    send("player_join", {user_id = player.UserId, username = player.Name})
end)
Players.PlayerRemoving:Connect(function(player)
    send("player_leave", {user_id = player.UserId, username = player.Name})
end)

task.spawn(function()
    while task.wait(CONFIG.INTERVAL) do
        send("heartbeat", {
            server_time = os.time(),
            place_version = game.PlaceVersion,
        })
    end
end)

print("[ROSTISLAV MONITOR V3] Server telemetry started.")
