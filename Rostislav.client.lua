--[[
    ROSTISLAV GUI
    Roblox Studio developer panel for your own experience.
    Install: place this LocalScript in StarterPlayer > StarterPlayerScripts.
    Aim Assist targets only NPC models tagged "AimDummy" with CollectionService.
    Speed and ESP are local testing utilities; secure gameplay rules on the server.
]]

local Players = game:GetService("Players")
local TweenService = game:GetService("TweenService")
local UserInputService = game:GetService("UserInputService")
local RunService = game:GetService("RunService")
local CollectionService = game:GetService("CollectionService")
local Workspace = game:GetService("Workspace")

local LocalPlayer = Players.LocalPlayer
local PlayerGui = LocalPlayer:WaitForChild("PlayerGui")

local CONFIG = {
    WalkSpeed = 24,
    NormalWalkSpeed = 16,
    AimSmoothness = 0.14,
    AimMaxDistance = 180,
    DummyTag = "AimDummy",
}

local COLORS = {
    bg = Color3.fromRGB(15, 17, 25),
    panel = Color3.fromRGB(23, 26, 38),
    panel2 = Color3.fromRGB(31, 35, 50),
    accent = Color3.fromRGB(126, 105, 255),
    accent2 = Color3.fromRGB(87, 205, 255),
    text = Color3.fromRGB(242, 243, 255),
    muted = Color3.fromRGB(145, 151, 174),
    green = Color3.fromRGB(75, 220, 155),
    red = Color3.fromRGB(255, 100, 120),
}

local state = {
    minimized = false,
    speed = false,
    esp = false,
    aim = false,
    closed = false,
}
local highlights = {}
local connections = {}

local function make(className, props, parent)
    local obj = Instance.new(className)
    for key, value in pairs(props or {}) do
        obj[key] = value
    end
    obj.Parent = parent
    return obj
end

local function tween(obj, duration, props, style)
    local info = TweenInfo.new(duration, style or Enum.EasingStyle.Quint, Enum.EasingDirection.Out)
    local tw = TweenService:Create(obj, info, props)
    tw:Play()
    return tw
end

local gui = make("ScreenGui", {
    Name = "RostislavGUI",
    ResetOnSpawn = false,
    ZIndexBehavior = Enum.ZIndexBehavior.Sibling,
}, PlayerGui)

local shadow = make("Frame", {
    Name = "Shadow",
    AnchorPoint = Vector2.new(0.5, 0.5),
    Position = UDim2.fromScale(0.5, 0.5),
    Size = UDim2.fromOffset(430, 390),
    BackgroundColor3 = Color3.new(0, 0, 0),
    BackgroundTransparency = 0.55,
    BorderSizePixel = 0,
}, gui)
make("UICorner", {CornerRadius = UDim.new(0, 18)}, shadow)

local main = make("Frame", {
    Name = "Main",
    AnchorPoint = Vector2.new(0.5, 0.5),
    Position = UDim2.fromScale(0.5, 0.5),
    Size = UDim2.fromOffset(420, 380),
    BackgroundColor3 = COLORS.bg,
    BorderSizePixel = 0,
    ClipsDescendants = true,
}, gui)
make("UICorner", {CornerRadius = UDim.new(0, 16)}, main)
make("UIStroke", {Color = Color3.fromRGB(65, 68, 100), Transparency = 0.45, Thickness = 1}, main)

local header = make("Frame", {
    Size = UDim2.new(1, 0, 0, 64),
    BackgroundColor3 = COLORS.panel,
    BorderSizePixel = 0,
}, main)
make("UICorner", {CornerRadius = UDim.new(0, 16)}, header)
make("Frame", {
    Position = UDim2.new(0, 0, 1, -16),
    Size = UDim2.new(1, 0, 0, 16),
    BackgroundColor3 = COLORS.panel,
    BorderSizePixel = 0,
}, header)

local logo = make("Frame", {
    Position = UDim2.fromOffset(16, 13),
    Size = UDim2.fromOffset(38, 38),
    BackgroundColor3 = COLORS.accent,
    BorderSizePixel = 0,
}, header)
make("UICorner", {CornerRadius = UDim.new(0, 12)}, logo)
make("TextLabel", {
    Size = UDim2.fromScale(1, 1),
    BackgroundTransparency = 1,
    Text = "R",
    TextColor3 = Color3.new(1, 1, 1),
    TextSize = 23,
    Font = Enum.Font.GothamBlack,
}, logo)

make("TextLabel", {
    Position = UDim2.fromOffset(64, 12),
    Size = UDim2.fromOffset(210, 23),
    BackgroundTransparency = 1,
    Text = "ROSTISLAV",
    TextColor3 = COLORS.text,
    TextSize = 17,
    Font = Enum.Font.GothamBold,
    TextXAlignment = Enum.TextXAlignment.Left,
}, header)
make("TextLabel", {
    Position = UDim2.fromOffset(65, 35),
    Size = UDim2.fromOffset(210, 16),
    BackgroundTransparency = 1,
    Text = "STUDIO DEVELOPER PANEL",
    TextColor3 = COLORS.muted,
    TextSize = 9,
    Font = Enum.Font.GothamMedium,
    TextXAlignment = Enum.TextXAlignment.Left,
}, header)

local function topButton(text, x, color)
    local b = make("TextButton", {
        Position = UDim2.new(1, x, 0, 17),
        Size = UDim2.fromOffset(30, 30),
        BackgroundColor3 = color,
        Text = text,
        TextColor3 = COLORS.text,
        TextSize = 16,
        Font = Enum.Font.GothamBold,
        AutoButtonColor = false,
        BorderSizePixel = 0,
    }, header)
    make("UICorner", {CornerRadius = UDim.new(0, 9)}, b)
    b.MouseEnter:Connect(function() tween(b, 0.15, {BackgroundTransparency = 0.15}) end)
    b.MouseLeave:Connect(function() tween(b, 0.15, {BackgroundTransparency = 0}) end)
    return b
end

local minimizeButton = topButton("—", -76, COLORS.panel2)
local closeButton = topButton("×", -40, Color3.fromRGB(125, 48, 67))

local body = make("Frame", {
    Position = UDim2.fromOffset(14, 76),
    Size = UDim2.new(1, -28, 1, -90),
    BackgroundTransparency = 1,
}, main)

local tabs = make("Frame", {
    Size = UDim2.new(1, 0, 0, 38),
    BackgroundTransparency = 1,
}, body)
make("UIListLayout", {
    FillDirection = Enum.FillDirection.Horizontal,
    Padding = UDim.new(0, 7),
    SortOrder = Enum.SortOrder.LayoutOrder,
}, tabs)

local content = make("Frame", {
    Position = UDim2.fromOffset(0, 48),
    Size = UDim2.new(1, 0, 1, -48),
    BackgroundTransparency = 1,
}, body)

local function createTab(name, icon, order)
    local b = make("TextButton", {
        Size = UDim2.new(0, 125, 1, 0),
        BackgroundColor3 = COLORS.panel2,
        Text = icon .. "  " .. name,
        TextColor3 = COLORS.muted,
        TextSize = 11,
        Font = Enum.Font.GothamSemibold,
        AutoButtonColor = false,
        LayoutOrder = order,
    }, tabs)
    make("UICorner", {CornerRadius = UDim.new(0, 10)}, b)
    return b
end

local homeTab = createTab("TOOLS", "✦", 1)
local playersTab = createTab("PLAYERS", "♙", 2)
local infoTab = createTab("INFO", "ⓘ", 3)

local pages = {}
local function createPage(name)
    local page = make("ScrollingFrame", {
        Name = name,
        Size = UDim2.fromScale(1, 1),
        BackgroundTransparency = 1,
        BorderSizePixel = 0,
        ScrollBarThickness = 3,
        ScrollBarImageColor3 = COLORS.accent,
        CanvasSize = UDim2.new(),
        Visible = false,
    }, content)
    local layout = make("UIListLayout", {
        Padding = UDim.new(0, 9),
        SortOrder = Enum.SortOrder.LayoutOrder,
    }, page)
    layout:GetPropertyChangedSignal("AbsoluteContentSize"):Connect(function()
        page.CanvasSize = UDim2.fromOffset(0, layout.AbsoluteContentSize.Y + 8)
    end)
    pages[name] = page
    return page
end

local toolsPage = createPage("Tools")
local playerPage = createPage("Players")
local infoPage = createPage("Info")

local function section(parent, title, subtitle)
    local wrap = make("Frame", {
        Size = UDim2.new(1, -4, 0, 45),
        BackgroundTransparency = 1,
    }, parent)
    make("TextLabel", {
        Size = UDim2.new(1, 0, 0, 22),
        BackgroundTransparency = 1,
        Text = title,
        TextColor3 = COLORS.text,
        TextSize = 13,
        Font = Enum.Font.GothamBold,
        TextXAlignment = Enum.TextXAlignment.Left,
    }, wrap)
    make("TextLabel", {
        Position = UDim2.fromOffset(0, 22),
        Size = UDim2.new(1, 0, 0, 18),
        BackgroundTransparency = 1,
        Text = subtitle,
        TextColor3 = COLORS.muted,
        TextSize = 10,
        Font = Enum.Font.Gotham,
        TextXAlignment = Enum.TextXAlignment.Left,
    }, wrap)
end

local function createToggle(parent, title, description, icon, initial, callback)
    local card = make("Frame", {
        Size = UDim2.new(1, -4, 0, 58),
        BackgroundColor3 = COLORS.panel,
        BorderSizePixel = 0,
    }, parent)
    make("UICorner", {CornerRadius = UDim.new(0, 12)}, card)
    local iconBox = make("Frame", {
        Position = UDim2.fromOffset(10, 10),
        Size = UDim2.fromOffset(38, 38),
        BackgroundColor3 = COLORS.panel2,
        BorderSizePixel = 0,
    }, card)
    make("UICorner", {CornerRadius = UDim.new(0, 10)}, iconBox)
    make("TextLabel", {
        Size = UDim2.fromScale(1, 1),
        BackgroundTransparency = 1,
        Text = icon,
        TextColor3 = COLORS.accent2,
        TextSize = 17,
        Font = Enum.Font.GothamBold,
    }, iconBox)
    make("TextLabel", {
        Position = UDim2.fromOffset(58, 10),
        Size = UDim2.new(1, -130, 0, 19),
        BackgroundTransparency = 1,
        Text = title,
        TextColor3 = COLORS.text,
        TextSize = 12,
        Font = Enum.Font.GothamSemibold,
        TextXAlignment = Enum.TextXAlignment.Left,
    }, card)
    make("TextLabel", {
        Position = UDim2.fromOffset(58, 30),
        Size = UDim2.new(1, -130, 0, 16),
        BackgroundTransparency = 1,
        Text = description,
        TextColor3 = COLORS.muted,
        TextSize = 9,
        Font = Enum.Font.Gotham,
        TextXAlignment = Enum.TextXAlignment.Left,
    }, card)
    local switch = make("TextButton", {
        AnchorPoint = Vector2.new(1, 0.5),
        Position = UDim2.new(1, -12, 0.5, 0),
        Size = UDim2.fromOffset(42, 23),
        BackgroundColor3 = initial and COLORS.accent or COLORS.panel2,
        Text = "",
        AutoButtonColor = false,
        BorderSizePixel = 0,
    }, card)
    make("UICorner", {CornerRadius = UDim.new(1, 0)}, switch)
    local knob = make("Frame", {
        Position = initial and UDim2.new(1, -20, 0, 3) or UDim2.fromOffset(3, 3),
        Size = UDim2.fromOffset(17, 17),
        BackgroundColor3 = Color3.new(1, 1, 1),
        BorderSizePixel = 0,
    }, switch)
    make("UICorner", {CornerRadius = UDim.new(1, 0)}, knob)
    local value = initial
    local function set(nextValue)
        value = nextValue
        tween(switch, 0.18, {BackgroundColor3 = value and COLORS.accent or COLORS.panel2})
        tween(knob, 0.18, {Position = value and UDim2.new(1, -20, 0, 3) or UDim2.fromOffset(3, 3)})
        callback(value)
    end
    switch.Activated:Connect(function() set(not value) end)
    return set
end

section(toolsPage, "PLAYER UTILITIES", "Local testing tools for your own experience")

local setSpeed
setSpeed = createToggle(toolsPage, "Speed Boost", "WalkSpeed test: 24 studs/sec", "➤", false, function(enabled)
    state.speed = enabled
    local character = LocalPlayer.Character
    local humanoid = character and character:FindFirstChildOfClass("Humanoid")
    if humanoid then
        humanoid.WalkSpeed = enabled and CONFIG.WalkSpeed or CONFIG.NormalWalkSpeed
    end
end)

createToggle(toolsPage, "Player ESP", "Highlight characters in this test server", "◎", false, function(enabled)
    state.esp = enabled
    local function applyPlayer(player)
        if player == LocalPlayer then return end
        local character = player.Character
        if not character then return end
        if enabled then
            if not highlights[player] then
                local h = Instance.new("Highlight")
                h.Name = "RostislavESP"
                h.FillColor = COLORS.accent
                h.OutlineColor = COLORS.accent2
                h.FillTransparency = 0.72
                h.OutlineTransparency = 0.05
                h.DepthMode = Enum.HighlightDepthMode.AlwaysOnTop
                h.Adornee = character
                h.Parent = gui
                highlights[player] = h
            else
                highlights[player].Adornee = character
            end
        elseif highlights[player] then
            highlights[player]:Destroy()
            highlights[player] = nil
        end
    end
    for _, player in ipairs(Players:GetPlayers()) do applyPlayer(player) end
end)

createToggle(toolsPage, "Aim Assist", "Camera assist for NPCs tagged AimDummy", "⌖", false, function(enabled)
    state.aim = enabled
end)

section(toolsPage, "QUICK NOTE", "Tag your training NPC models with AimDummy in Studio.")

section(playerPage, "SERVER PLAYERS", "Live player list for testing")
local playerList = make("Frame", {
    Size = UDim2.new(1, -4, 0, 1),
    BackgroundTransparency = 1,
}, playerPage)
local playerLayout = make("UIListLayout", {
    Padding = UDim.new(0, 7),
    SortOrder = Enum.SortOrder.LayoutOrder,
}, playerList)

local function refreshPlayers()
    for _, child in ipairs(playerList:GetChildren()) do
        if child:IsA("Frame") then child:Destroy() end
    end
    for _, player in ipairs(Players:GetPlayers()) do
        local row = make("Frame", {
            Size = UDim2.new(1, 0, 0, 43),
            BackgroundColor3 = COLORS.panel,
            BorderSizePixel = 0,
        }, playerList)
        make("UICorner", {CornerRadius = UDim.new(0, 10)}, row)
        make("TextLabel", {
            Position = UDim2.fromOffset(12, 0),
            Size = UDim2.new(1, -24, 1, 0),
            BackgroundTransparency = 1,
            Text = (player == LocalPlayer and "YOU  •  " or "") .. player.DisplayName .. "  (@" .. player.Name .. ")",
            TextColor3 = COLORS.text,
            TextSize = 11,
            Font = Enum.Font.GothamMedium,
            TextXAlignment = Enum.TextXAlignment.Left,
        }, row)
    end
    task.defer(function()
        playerList.Size = UDim2.new(1, -4, 0, playerLayout.AbsoluteContentSize.Y)
    end)
end

section(infoPage, "ROSTISLAV GUI", "Developer build • Roblox Studio")
local infoCard = make("Frame", {
    Size = UDim2.new(1, -4, 0, 116),
    BackgroundColor3 = COLORS.panel,
    BorderSizePixel = 0,
}, infoPage)
make("UICorner", {CornerRadius = UDim.new(0, 12)}, infoCard)
make("TextLabel", {
    Position = UDim2.fromOffset(14, 12),
    Size = UDim2.new(1, -28, 1, -24),
    BackgroundTransparency = 1,
    Text = "Version 1.0\n\n• Single LocalScript\n• Animated interface\n• Minimize / close controls\n• Speed, ESP, player list\n• Aim assist for tagged training NPCs only",
    TextColor3 = COLORS.muted,
    TextSize = 11,
    Font = Enum.Font.Gotham,
    TextXAlignment = Enum.TextXAlignment.Left,
    TextYAlignment = Enum.TextYAlignment.Top,
}, infoCard)

local function showPage(name, activeButton)
    for pageName, page in pairs(pages) do
        page.Visible = pageName == name
    end
    for _, button in ipairs({homeTab, playersTab, infoTab}) do
        local active = button == activeButton
        tween(button, 0.16, {
            BackgroundColor3 = active and COLORS.accent or COLORS.panel2,
            TextColor3 = active and COLORS.text or COLORS.muted,
        })
    end
end

homeTab.Activated:Connect(function() showPage("Tools", homeTab) end)
playersTab.Activated:Connect(function() refreshPlayers(); showPage("Players", playersTab) end)
infoTab.Activated:Connect(function() showPage("Info", infoTab) end)
showPage("Tools", homeTab)
refreshPlayers()

Players.PlayerAdded:Connect(refreshPlayers)
Players.PlayerRemoving:Connect(function(player)
    if highlights[player] then highlights[player]:Destroy(); highlights[player] = nil end
    refreshPlayers()
end)

LocalPlayer.CharacterAdded:Connect(function(character)
    local humanoid = character:WaitForChild("Humanoid", 8)
    if humanoid and state.speed then humanoid.WalkSpeed = CONFIG.WalkSpeed end
    if state.esp then
        task.wait(0.25)
        for _, player in ipairs(Players:GetPlayers()) do
            if player ~= LocalPlayer and player.Character then
                local h = highlights[player]
                if h then h.Adornee = player.Character end
            end
        end
    end
end)

local function getNearestDummy()
    local camera = Workspace.CurrentCamera
    if not camera then return nil end
    local bestPart, bestDistance = nil, CONFIG.AimMaxDistance
    for _, model in ipairs(CollectionService:GetTagged(CONFIG.DummyTag)) do
        if model:IsA("Model") then
            local humanoid = model:FindFirstChildOfClass("Humanoid")
            local part = model:FindFirstChild("Head") or model:FindFirstChild("HumanoidRootPart")
            if humanoid and humanoid.Health > 0 and part and part:IsA("BasePart") then
                local screenPoint, onScreen = camera:WorldToViewportPoint(part.Position)
                if onScreen then
                    local center = camera.ViewportSize / 2
                    local distance = (Vector2.new(screenPoint.X, screenPoint.Y) - center).Magnitude
                    if distance < bestDistance then
                        bestDistance = distance
                        bestPart = part
                    end
                end
            end
        end
    end
    return bestPart
end

connections.aim = RunService.RenderStepped:Connect(function()
    if not state.aim then return end
    local camera = Workspace.CurrentCamera
    local target = getNearestDummy()
    if camera and target then
        local desired = CFrame.lookAt(camera.CFrame.Position, target.Position)
        camera.CFrame = camera.CFrame:Lerp(desired, CONFIG.AimSmoothness)
    end
end)

minimizeButton.Activated:Connect(function()
    state.minimized = not state.minimized
    body.Visible = not state.minimized
    local targetHeight = state.minimized and 64 or 380
    tween(main, 0.25, {Size = UDim2.fromOffset(420, targetHeight)})
    tween(shadow, 0.25, {Size = UDim2.fromOffset(430, targetHeight + 10)})
    minimizeButton.Text = state.minimized and "＋" or "—"
end)

closeButton.Activated:Connect(function()
    state.closed = true
    tween(main, 0.2, {Size = UDim2.fromOffset(0, 0), BackgroundTransparency = 1})
    tween(shadow, 0.2, {Size = UDim2.fromOffset(0, 0), BackgroundTransparency = 1})
    task.delay(0.22, function()
        for _, connection in pairs(connections) do connection:Disconnect() end
        for _, highlight in pairs(highlights) do highlight:Destroy() end
        gui:Destroy()
    end)
end)

-- Drag the panel from its header.
local dragging, dragStart, startPos
header.InputBegan:Connect(function(input)
    if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
        dragging = true
        dragStart = input.Position
        startPos = main.Position
        input.Changed:Connect(function()
            if input.UserInputState == Enum.UserInputState.End then dragging = false end
        end)
    end
end)
UserInputService.InputChanged:Connect(function(input)
    if dragging and (input.UserInputType == Enum.UserInputType.MouseMovement or input.UserInputType == Enum.UserInputType.Touch) then
        local delta = input.Position - dragStart
        main.Position = UDim2.new(startPos.X.Scale, startPos.X.Offset + delta.X, startPos.Y.Scale, startPos.Y.Offset + delta.Y)
        shadow.Position = main.Position
    end
end)

-- Entrance animation.
main.Size = UDim2.fromOffset(390, 350)
shadow.Size = UDim2.fromOffset(400, 360)
tween(main, 0.35, {Size = UDim2.fromOffset(420, 380)}, Enum.EasingStyle.Back)
tween(shadow, 0.35, {Size = UDim2.fromOffset(430, 390)}, Enum.EasingStyle.Back)
