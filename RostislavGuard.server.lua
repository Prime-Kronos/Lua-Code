--[[
ROSTISLAV SERVER GUARD
Install as a Script in ServerScriptService in YOUR experience.
This is a conservative baseline, not a complete anti-cheat.
Adapt MAX_WALKSPEED to your own sprint/perk systems.
]]
local Players = game:GetService("Players")

local MAX_WALKSPEED = 24
local CHECK_INTERVAL = 1
local STRIKE_LIMIT = 3

local strikes = {}

local function monitorCharacter(player, character)
    local humanoid = character:WaitForChild("Humanoid", 10)
    if not humanoid then return end

    humanoid:GetPropertyChangedSignal("WalkSpeed"):Connect(function()
        if humanoid.WalkSpeed > MAX_WALKSPEED then
            strikes[player] = (strikes[player] or 0) + 1
            humanoid.WalkSpeed = MAX_WALKSPEED
            warn(("[RostislavGuard] WalkSpeed corrected for %s (strike %d)"):format(player.Name, strikes[player]))
        end
    end)

    task.spawn(function()
        while player.Parent and character.Parent and humanoid.Parent do
            task.wait(CHECK_INTERVAL)
            if humanoid.WalkSpeed > MAX_WALKSPEED then
                strikes[player] = (strikes[player] or 0) + 1
                humanoid.WalkSpeed = MAX_WALKSPEED
                warn(("[RostislavGuard] Repeated speed violation: %s"):format(player.Name))
            end
        end
    end)
end

Players.PlayerAdded:Connect(function(player)
    strikes[player] = 0
    player.CharacterAdded:Connect(function(character)
        monitorCharacter(player, character)
    end)
    if player.Character then monitorCharacter(player, player.Character) end
end)

Players.PlayerRemoving:Connect(function(player)
    strikes[player] = nil
end)

for _, player in ipairs(Players:GetPlayers()) do
    strikes[player] = 0
    player.CharacterAdded:Connect(function(character)
        monitorCharacter(player, character)
    end)
    if player.Character then monitorCharacter(player, player.Character) end
end

-- IMPORTANT:
-- Validate every gameplay RemoteEvent on the server:
-- * check that the player is allowed to perform the requested action
-- * validate types, ranges, ownership, distance and game state
-- * rate-limit requests per player
-- Never trust client-supplied damage, currency, inventory or target data.
