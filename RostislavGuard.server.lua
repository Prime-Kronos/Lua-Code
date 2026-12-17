--[[
ROSTISLAV SERVER GUARD + ADMIN API
Install as a Script in ServerScriptService in YOUR Roblox experience.
IMPORTANT: replace 123456789 with your Roblox numeric UserId before publishing.
This server-side allowlist is the authority. Never trust a client-side admin flag.
]]
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

-- Add your Roblox numeric UserId(s) here.
local ADMIN_USER_IDS = {
    [123456789] = true, -- REPLACE THIS
}

local MAX_WALKSPEED = 24
local CHECK_INTERVAL = 1
local strikes = {}
local lastRequest = {}
local audit = {}
local AUDIT_LIMIT = 30
local REQUEST_COOLDOWN = 1.25

local function logAudit(text)
    local entry = os.date("!%H:%M:%S") .. " UTC  " .. tostring(text)
    table.insert(audit, entry)
    if #audit > AUDIT_LIMIT then table.remove(audit, 1) end
    warn("[RostislavGuard] " .. entry)
end

local function isAdmin(player)
    return ADMIN_USER_IDS[player.UserId] == true
end

local function getTarget(admin, name)
    if type(name) ~= "string" or name == "" then return admin end
    local query = string.lower(string.sub(name, 1, 32))
    for _, candidate in ipairs(Players:GetPlayers()) do
        if string.lower(candidate.Name) == query then return candidate end
    end
    return nil
end

local remoteFunction = ReplicatedStorage:FindFirstChild("RostislavAdminFunction")
if remoteFunction then remoteFunction:Destroy() end
remoteFunction = Instance.new("RemoteFunction")
remoteFunction.Name = "RostislavAdminFunction"
remoteFunction.Parent = ReplicatedStorage

local broadcast = ReplicatedStorage:FindFirstChild("RostislavAdminEvent")
if broadcast then broadcast:Destroy() end
broadcast = Instance.new("RemoteEvent")
broadcast.Name = "RostislavAdminEvent"
broadcast.Parent = ReplicatedStorage

remoteFunction.OnServerInvoke = function(player, action, targetName, value)
    if not isAdmin(player) then
        logAudit(("BLOCKED unauthorized admin API call from %s (%d), action=%s")
            :format(player.Name, player.UserId, tostring(action):sub(1, 40)))
        return "Access denied: not on server admin allowlist"
    end

    local now = os.clock()
    if lastRequest[player] and now - lastRequest[player] < REQUEST_COOLDOWN then
        logAudit("Rate-limited admin request from " .. player.Name)
        return "Please wait before the next admin action"
    end
    lastRequest[player] = now

    if type(action) ~= "string" then
        logAudit("Malformed admin request from " .. player.Name)
        return "Invalid request"
    end

    if action == "Audit" then
        logAudit("Security audit viewed by " .. player.Name)
        if #audit == 0 then return "Security audit is clear" end
        return table.concat(audit, "\n")
    end

    if action == "Announce" then
        if type(value) ~= "string" or #value < 1 or #value > 160 then
            return "Announcement must be 1-160 characters"
        end
        broadcast:FireAllClients("[ADMIN] " .. value)
        logAudit("Announcement sent by " .. player.Name)
        return "Announcement sent to this server"
    end

    local target = getTarget(player, targetName)
    if not target then return "Player not found (use exact username)" end
    local character = target.Character
    local humanoid = character and character:FindFirstChildOfClass("Humanoid")
    local root = character and character:FindFirstChild("HumanoidRootPart")
    local adminCharacter = player.Character
    local adminRoot = adminCharacter and adminCharacter:FindFirstChild("HumanoidRootPart")

    if action == "Heal" then
        if not humanoid then return "Target character is unavailable" end
        humanoid.Health = humanoid.MaxHealth
    elseif action == "Goto" then
        if not root or not adminRoot then return "Character unavailable" end
        adminRoot.CFrame = root.CFrame * CFrame.new(0, 0, -4)
    elseif action == "Bring" then
        if not root or not adminRoot then return "Character unavailable" end
        root.CFrame = adminRoot.CFrame * CFrame.new(0, 0, -4)
    elseif action == "Freeze" then
        if not root then return "Target character is unavailable" end
        root.Anchored = true
    elseif action == "Unfreeze" then
        if not root then return "Target character is unavailable" end
        root.Anchored = false
    else
        logAudit("Unknown admin action from " .. player.Name .. ": " .. action:sub(1, 40))
        return "Unknown admin action"
    end

    logAudit(("%s used %s on %s"):format(player.Name, action, target.Name))
    return action .. " completed for " .. target.Name
end

local function monitorCharacter(player, character)
    local humanoid = character:WaitForChild("Humanoid", 10)
    if not humanoid then return end

    humanoid:GetPropertyChangedSignal("WalkSpeed"):Connect(function()
        if humanoid.WalkSpeed > MAX_WALKSPEED then
            strikes[player] = (strikes[player] or 0) + 1
            humanoid.WalkSpeed = MAX_WALKSPEED
            logAudit(("WalkSpeed corrected for %s (strike %d)"):format(player.Name, strikes[player]))
        end
    end)

    task.spawn(function()
        while player.Parent and character.Parent and humanoid.Parent do
            task.wait(CHECK_INTERVAL)
            if humanoid.WalkSpeed > MAX_WALKSPEED then
                strikes[player] = (strikes[player] or 0) + 1
                humanoid.WalkSpeed = MAX_WALKSPEED
                logAudit("Repeated WalkSpeed violation: " .. player.Name)
            end
        end
    end)
end

local function setupPlayer(player)
    strikes[player] = 0
    player.CharacterAdded:Connect(function(character)
        monitorCharacter(player, character)
    end)
    if player.Character then monitorCharacter(player, player.Character) end
end

Players.PlayerAdded:Connect(setupPlayer)
Players.PlayerRemoving:Connect(function(player)
    strikes[player] = nil
    lastRequest[player] = nil
end)
for _, player in ipairs(Players:GetPlayers()) do setupPlayer(player) end

-- SECURITY NOTES:
-- Roblox clients cannot reliably detect arbitrary third-party client-side inspection.
-- This audit detects unauthorized calls to THIS admin API and malformed/rate-limited requests.
-- For real anti-cheat, validate every gameplay RemoteEvent on the server:
-- check permissions, types, ranges, ownership, distance, game state and request frequency.
-- Never trust client-supplied damage, currency, inventory or target data.
