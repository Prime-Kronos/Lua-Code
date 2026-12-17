-- ROSTISLAV SERVER AUDIT V1
-- Install as a Script in ServerScriptService in your own Roblox experience.
-- This is a safe server-side audit helper. It does not magically intercept every
-- RemoteEvent. Call AuditRemote(...) from your own server handlers after validation.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local HttpService = game:GetService("HttpService")

local folder = ReplicatedStorage:FindFirstChild("RostislavMonitor")
if not folder then
    folder = Instance.new("Folder")
    folder.Name = "RostislavMonitor"
    folder.Parent = ReplicatedStorage
end

local event = folder:FindFirstChild("AuditFeed")
if not event then
    event = Instance.new("RemoteEvent")
    event.Name = "AuditFeed"
    event.Parent = folder
end

local recent = {}
local WINDOW = 10
local MAX_EVENTS_PER_WINDOW = 30

local function audit(player, category, detail)
    if not player or not player:IsA("Player") then return end
    local now = os.clock()
    local bucket = recent[player] or {times = {}}
    recent[player] = bucket
    local kept = {}
    for _, t in ipairs(bucket.times) do
        if now - t < WINDOW then table.insert(kept, t) end
    end
    bucket.times = kept
    table.insert(bucket.times, now)

    local suspicious = #bucket.times > MAX_EVENTS_PER_WINDOW
    local message = {
        id = HttpService:GenerateGUID(false),
        at = os.time(),
        userId = player.UserId,
        player = player.Name,
        category = tostring(category):sub(1, 40),
        detail = tostring(detail):sub(1, 180),
        suspicious = suspicious
    }
    -- Feed is sent only to the affected player for local developer testing.
    -- Replace this recipient policy with a trusted admin allowlist for production.
    event:FireClient(player, message)
    if suspicious then
        warn(("[ROSTISLAV AUDIT] High event rate from %s (%d): %s"):format(player.Name, player.UserId, message.detail))
    end
end

-- Example usage in your own server-owned RemoteEvent handler:
-- SomeRemote.OnServerEvent:Connect(function(player, amount)
--     if typeof(amount) ~= "number" or amount < 0 or amount > 100 then
--         audit(player, "InvalidArgument", "amount failed validation")
--         return
--     end
--     -- Validate permissions, distance, ownership, cooldown and game state here.
-- end)

_G.RostislavAudit = audit

Players.PlayerRemoving:Connect(function(player)
    recent[player] = nil
end)

print("[ROSTISLAV SERVER AUDIT] Ready. Integrate audit(...) into validated remote handlers.")
