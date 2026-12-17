-- ROSTISLAV UNIVERSAL DEV TOOLS V1
-- For development and debugging in your own Roblox experience.
-- Install as a LocalScript in StarterPlayer > StarterPlayerScripts.
-- Optional: tag NPC models with CollectionService tag "NPC".

local Players = game:GetService("Players")
local CollectionService = game:GetService("CollectionService")
local LogService = game:GetService("LogService")
local UserInputService = game:GetService("UserInputService")

local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")

local previous = playerGui:FindFirstChild("RostislavDevTools")
if previous then previous:Destroy() end

local theme = {
    bg = Color3.fromRGB(13, 12, 18),
    panel = Color3.fromRGB(24, 21, 33),
    panel2 = Color3.fromRGB(35, 30, 47),
    purple = Color3.fromRGB(139, 92, 246),
    green = Color3.fromRGB(74, 222, 128),
    red = Color3.fromRGB(248, 113, 113),
    text = Color3.fromRGB(245, 243, 255),
    muted = Color3.fromRGB(169, 161, 185)
}

local gui = Instance.new("ScreenGui")
gui.Name = "RostislavDevTools"
gui.ResetOnSpawn = false
gui.Parent = playerGui

local main = Instance.new("Frame")
main.Name = "Window"
main.Size = UDim2.fromOffset(390, 430)
main.Position = UDim2.new(1, -410, 0.5, -215)
main.BackgroundColor3 = theme.bg
main.BorderSizePixel = 0
main.Parent = gui
Instance.new("UICorner", main).CornerRadius = UDim.new(0, 14)
local outline = Instance.new("UIStroke", main)
outline.Color = theme.purple
outline.Transparency = 0.35
outline.Thickness = 1.4

local function makeLabel(parent, text, size, position, fontSize, color, font)
    local label = Instance.new("TextLabel")
    label.BackgroundTransparency = 1
    label.Size = size
    label.Position = position
    label.Font = font or Enum.Font.Gotham
    label.Text = text
    label.TextColor3 = color or theme.text
    label.TextSize = fontSize or 12
    label.TextXAlignment = Enum.TextXAlignment.Left
    label.TextYAlignment = Enum.TextYAlignment.Center
    label.Parent = parent
    return label
end

local header = Instance.new("Frame")
header.Size = UDim2.new(1, 0, 0, 54)
header.BackgroundColor3 = theme.panel
header.BorderSizePixel = 0
header.Parent = main
Instance.new("UICorner", header).CornerRadius = UDim.new(0, 14)
makeLabel(header, "ROSTISLAV  /  DEVTOOLS", UDim2.new(1, -60, 0, 23), UDim2.fromOffset(15, 6), 15, theme.text, Enum.Font.GothamBold)
makeLabel(header, "UNIVERSAL DEVELOPMENT TOOLKIT", UDim2.new(1, -60, 0, 16), UDim2.fromOffset(16, 29), 9, theme.muted)

local close = Instance.new("TextButton")
close.Size = UDim2.fromOffset(30, 30)
close.Position = UDim2.new(1, -41, 0, 12)
close.BackgroundColor3 = theme.panel2
close.Text = "×"
close.TextColor3 = theme.text
close.TextSize = 20
close.Font = Enum.Font.GothamBold
close.Parent = header
Instance.new("UICorner", close).CornerRadius = UDim.new(0, 8)
close.MouseButton1Click:Connect(function() gui:Destroy() end)

-- Drag window
local dragging, dragStart, startPosition
header.InputBegan:Connect(function(input)
    if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
        dragging = true
        dragStart = input.Position
        startPosition = main.Position
        input.Changed:Connect(function()
            if input.UserInputState == Enum.UserInputState.End then dragging = false end
        end)
    end
end)
UserInputService.InputChanged:Connect(function(input)
    if dragging and (input.UserInputType == Enum.UserInputType.MouseMovement or input.UserInputType == Enum.UserInputType.Touch) then
        local delta = input.Position - dragStart
        main.Position = UDim2.new(startPosition.X.Scale, startPosition.X.Offset + delta.X, startPosition.Y.Scale, startPosition.Y.Offset + delta.Y)
    end
end)

local tabs = Instance.new("Frame")
tabs.BackgroundTransparency = 1
tabs.Position = UDim2.fromOffset(12, 64)
tabs.Size = UDim2.new(1, -24, 0, 34)
tabs.Parent = main

local body = Instance.new("ScrollingFrame")
body.Name = "Content"
body.Position = UDim2.fromOffset(12, 108)
body.Size = UDim2.new(1, -24, 1, -120)
body.BackgroundColor3 = theme.panel
body.BorderSizePixel = 0
body.ScrollBarThickness = 4
body.ScrollBarImageColor3 = theme.purple
body.CanvasSize = UDim2.new()
body.AutomaticCanvasSize = Enum.AutomaticSize.Y
body.Parent = main
Instance.new("UICorner", body).CornerRadius = UDim.new(0, 10)
local bodyPadding = Instance.new("UIPadding", body)
bodyPadding.PaddingTop = UDim.new(0, 10)
bodyPadding.PaddingBottom = UDim.new(0, 10)
bodyPadding.PaddingLeft = UDim.new(0, 10)
bodyPadding.PaddingRight = UDim.new(0, 10)
local bodyLayout = Instance.new("UIListLayout", body)
bodyLayout.Padding = UDim.new(0, 7)
bodyLayout.SortOrder = Enum.SortOrder.LayoutOrder

local activeTab = "Overview"
local tabButtons = {}
local logEntries = {}
local selectedNpcHighlight

local function addCard(title, value, detail)
    local card = Instance.new("Frame")
    card.Size = UDim2.new(1, -4, 0, detail and 68 or 52)
    card.BackgroundColor3 = theme.panel2
    card.BorderSizePixel = 0
    card.Parent = body
    Instance.new("UICorner", card).CornerRadius = UDim.new(0, 8)
    makeLabel(card, title, UDim2.new(1, -18, 0, 17), UDim2.fromOffset(10, 6), 10, theme.muted, Enum.Font.GothamBold)
    makeLabel(card, value, UDim2.new(1, -18, 0, 21), UDim2.fromOffset(10, 23), 14, theme.text, Enum.Font.GothamSemibold)
    if detail then
        makeLabel(card, detail, UDim2.new(1, -18, 0, 15), UDim2.fromOffset(10, 46), 9, theme.muted)
    end
end

local function addButton(text, callback)
    local button = Instance.new("TextButton")
    button.Size = UDim2.new(1, -4, 0, 34)
    button.BackgroundColor3 = theme.purple
    button.BorderSizePixel = 0
    button.Text = text
    button.TextColor3 = Color3.new(1, 1, 1)
    button.Font = Enum.Font.GothamBold
    button.TextSize = 11
    button.Parent = body
    Instance.new("UICorner", button).CornerRadius = UDim.new(0, 8)
    button.MouseButton1Click:Connect(callback)
    return button
end

local function clearBody()
    for _, child in ipairs(body:GetChildren()) do
        if child ~= bodyLayout and child ~= bodyPadding then child:Destroy() end
    end
end

local function countDescendants()
    local count = 0
    for _, _ in ipairs(workspace:GetDescendants()) do count += 1 end
    return count
end

local function showOverview()
    clearBody()
    local character = player.Character
    local humanoid = character and character:FindFirstChildOfClass("Humanoid")
    local root = character and character:FindFirstChild("HumanoidRootPart")
    addCard("LOCAL PLAYER", player.Name, "UserId: " .. tostring(player.UserId))
    addCard("CHARACTER", humanoid and "Loaded" or "Not loaded", humanoid and ("Health: " .. math.floor(humanoid.Health) .. " / " .. math.floor(humanoid.MaxHealth)) or "Spawn a character to inspect stats")
    addCard("POSITION", root and tostring(root.Position:ToString()) or "Unavailable", "Client-side character position")
    addCard("PLAYERS", tostring(#Players:GetPlayers()), "Players currently in this server")
    addCard("WORKSPACE OBJECTS", tostring(countDescendants()), "Total descendants; may take a moment in large places")
    addCard("TAGGED NPCS", tostring(#CollectionService:GetTagged("NPC")), 'Models/instances tagged "NPC"')
    addButton("REFRESH OVERVIEW", showOverview)
end

local function showWorkspace()
    clearBody()
    local counts = {BasePart = 0, Model = 0, Folder = 0, RemoteEvent = 0, RemoteFunction = 0, Script = 0, LocalScript = 0}
    for _, item in ipairs(game:GetDescendants()) do
        if counts[item.ClassName] ~= nil then counts[item.ClassName] += 1 end
    end
    addCard("INSTANCE INVENTORY", tostring(countDescendants()), "Workspace descendants")
    for className, count in pairs(counts) do
        addCard(string.upper(className), tostring(count), "Instances found across the game tree")
    end
    addCard("NOTE", "Read-only scan", "This panel does not invoke, intercept, or modify RemoteEvents.")
    addButton("REFRESH INVENTORY", showWorkspace)
end

local function showNpcs()
    clearBody()
    local npcs = CollectionService:GetTagged("NPC")
    addCard("NPC REGISTRY", tostring(#npcs), 'Tag NPC models with CollectionService tag "NPC"')
    for _, npc in ipairs(npcs) do
        if npc and npc.Parent then
            local humanoid = npc:FindFirstChildOfClass("Humanoid")
            local healthText = humanoid and (math.floor(humanoid.Health) .. " / " .. math.floor(humanoid.MaxHealth)) or "No Humanoid"
            addCard(npc.Name, healthText, npc:GetFullName())
            local target = npc
            addButton("HIGHLIGHT: " .. npc.Name, function()
                if selectedNpcHighlight then selectedNpcHighlight:Destroy() selectedNpcHighlight = nil end
                local h = Instance.new("Highlight")
                h.Name = "RostislavNpcDebugHighlight"
                h.FillColor = theme.green
                h.OutlineColor = theme.green
                h.FillTransparency = 0.78
                h.DepthMode = Enum.HighlightDepthMode.AlwaysOnTop
                h.Adornee = target
                h.Parent = gui
                selectedNpcHighlight = h
            end)
        end
    end
    addButton("CLEAR NPC HIGHLIGHT", function()
        if selectedNpcHighlight then selectedNpcHighlight:Destroy() selectedNpcHighlight = nil end
    end)
    addButton("REFRESH NPC LIST", showNpcs)
end

local function showLogs()
    clearBody()
    addCard("CLIENT LOG BUFFER", tostring(#logEntries), "Recent messages captured after this tool started")
    if #logEntries == 0 then
        addCard("NO LOGS YET", "Waiting for messages", "Client log output is captured locally only")
    else
        for i = #logEntries, math.max(1, #logEntries - 39), -1 do
            local entry = logEntries[i]
            addCard(entry.kind, entry.message, entry.time)
        end
    end
    addButton("CLEAR LOG BUFFER", function()
        table.clear(logEntries)
        showLogs()
    end)
    addButton("REFRESH LOGS", showLogs)
end

LogService.MessageOut:Connect(function(message, messageType)
    local kind = tostring(messageType):gsub("Enum.MessageType.", "")
    table.insert(logEntries, {
        kind = kind,
        message = string.sub(tostring(message), 1, 180),
        time = os.date("%H:%M:%S")
    })
    if #logEntries > 100 then table.remove(logEntries, 1) end
end)

local pages = {
    Overview = showOverview,
    Workspace = showWorkspace,
    NPCs = showNpcs,
    Logs = showLogs
}

local function selectTab(name)
    activeTab = name
    for tabName, button in pairs(tabButtons) do
        button.BackgroundColor3 = tabName == activeTab and theme.purple or theme.panel2
    end
    pages[name]()
end

for index, name in ipairs({"Overview", "Workspace", "NPCs", "Logs"}) do
    local button = Instance.new("TextButton")
    button.Size = UDim2.new(0.25, -5, 1, 0)
    button.Position = UDim2.new((index - 1) * 0.25, (index - 1) * 5, 0, 0)
    button.BackgroundColor3 = theme.panel2
    button.BorderSizePixel = 0
    button.Text = name
    button.TextColor3 = theme.text
    button.Font = Enum.Font.GothamBold
    button.TextSize = 10
    button.Parent = tabs
    Instance.new("UICorner", button).CornerRadius = UDim.new(0, 7)
    tabButtons[name] = button
    button.MouseButton1Click:Connect(function() selectTab(name) end)
end

selectTab("Overview")
print("[ROSTISLAV DEVTOOLS] Loaded for", player.Name)
