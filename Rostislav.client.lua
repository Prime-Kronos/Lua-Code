--[[
ROSTISLAV UI V2 - Roblox Studio LocalScript for your own experience.
Install in StarterPlayer > StarterPlayerScripts.
Aim Assist is restricted to NPC Models tagged "AimDummy" with CollectionService.
This is a local developer/test panel; validate all gameplay on the server.
]]

local Players = game:GetService("Players")
local TweenService = game:GetService("TweenService")
local UserInputService = game:GetService("UserInputService")
local RunService = game:GetService("RunService")
local CollectionService = game:GetService("CollectionService")
local Workspace = game:GetService("Workspace")

local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")

local C = {
    black = Color3.fromRGB(7, 8, 11),
    panel = Color3.fromRGB(15, 17, 22),
    card = Color3.fromRGB(22, 24, 31),
    cardHover = Color3.fromRGB(31, 34, 43),
    line = Color3.fromRGB(43, 46, 57),
    white = Color3.fromRGB(245, 246, 250),
    muted = Color3.fromRGB(137, 143, 157),
    accent = Color3.fromRGB(170, 145, 255),
    accentDark = Color3.fromRGB(91, 70, 155),
    green = Color3.fromRGB(94, 224, 160),
    red = Color3.fromRGB(244, 91, 108),
}
local cfg = {speed = false, esp = false, aim = false, fov = 180, smooth = 0.16, maxDistance = 500}
local normalSpeed = 16
local highlights = {}
local alive = true

local function make(class, props, parent)
    local o = Instance.new(class)
    for k, v in pairs(props or {}) do o[k] = v end
    o.Parent = parent
    return o
end
local function round(o, radius)
    make("UICorner", {CornerRadius = UDim.new(0, radius or 10)}, o)
end
local function stroke(o, color, transparency, thickness)
    make("UIStroke", {Color = color or C.line, Transparency = transparency or 0, Thickness = thickness or 1}, o)
end
local function tw(o, t, props, style)
    local a = TweenService:Create(o, TweenInfo.new(t, style or Enum.EasingStyle.Quart, Enum.EasingDirection.Out), props)
    a:Play()
    return a
end
local function label(parent, text, size, pos, font, color, align)
    return make("TextLabel", {
        BackgroundTransparency = 1, Text = text, TextSize = size or 12,
        Position = pos or UDim2.new(), Size = UDim2.new(1, 0, 0, 20),
        Font = font or Enum.Font.Gotham, TextColor3 = color or C.white,
        TextXAlignment = align or Enum.TextXAlignment.Left,
    }, parent)
end

local gui = make("ScreenGui", {
    Name = "RostislavV2", ResetOnSpawn = false, IgnoreGuiInset = true,
    ZIndexBehavior = Enum.ZIndexBehavior.Sibling,
}, playerGui)

-- FOV indicator is deliberately a UI circle, not a world overlay.
local fovCircle = make("Frame", {
    Name = "FOVCircle", AnchorPoint = Vector2.new(0.5, 0.5),
    Position = UDim2.fromScale(0.5, 0.5), Size = UDim2.fromOffset(cfg.fov * 2, cfg.fov * 2),
    BackgroundTransparency = 1, Visible = true, ZIndex = 2,
}, gui)
round(fovCircle, 1000)
local circleStroke = make("UIStroke", {
    Color = C.accent, Thickness = 1.5, Transparency = 0.18,
}, fovCircle)

local main = make("Frame", {
    Name = "Window", AnchorPoint = Vector2.new(0.5, 0.5),
    Position = UDim2.fromScale(0.5, 0.5), Size = UDim2.fromOffset(520, 430),
    BackgroundColor3 = C.black, BorderSizePixel = 0, ClipsDescendants = true,
}, gui)
round(main, 16)
stroke(main, C.line, 0.1, 1)

local top = make("Frame", {Size = UDim2.new(1, 0, 0, 66), BackgroundColor3 = C.panel, BorderSizePixel = 0}, main)
round(top, 16)
make("Frame", {Position = UDim2.new(0, 0, 1, -14), Size = UDim2.new(1, 0, 0, 14), BackgroundColor3 = C.panel, BorderSizePixel = 0}, top)

local mark = make("Frame", {Position = UDim2.fromOffset(17, 14), Size = UDim2.fromOffset(38, 38), BackgroundColor3 = C.accent, BorderSizePixel = 0}, top)
round(mark, 11)
label(mark, "R", 21, UDim2.new(), Enum.Font.GothamBlack, C.black, Enum.TextXAlignment.Center).Size = UDim2.fromScale(1, 1)
label(top, "ROSTISLAV", 15, UDim2.fromOffset(66, 13), Enum.Font.GothamBold, C.white).Size = UDim2.fromOffset(180, 22)
label(top, "BLACK EDITION  /  V2.0", 9, UDim2.fromOffset(67, 36), Enum.Font.GothamMedium, C.muted).Size = UDim2.fromOffset(200, 15)

local function headerButton(txt, x, bg)
    local b = make("TextButton", {
        Position = UDim2.new(1, x, 0, 17), Size = UDim2.fromOffset(30, 30),
        BackgroundColor3 = bg, Text = txt, TextColor3 = C.white,
        TextSize = 15, Font = Enum.Font.GothamBold, AutoButtonColor = false, BorderSizePixel = 0,
    }, top)
    round(b, 9)
    b.MouseEnter:Connect(function() tw(b, .12, {BackgroundColor3 = C.cardHover}) end)
    b.MouseLeave:Connect(function() tw(b, .12, {BackgroundColor3 = bg}) end)
    return b
end
local minBtn = headerButton("—", -78, C.card)
local closeBtn = headerButton("×", -40, Color3.fromRGB(55, 28, 34))

local nav = make("Frame", {Position = UDim2.fromOffset(14, 80), Size = UDim2.new(0, 132, 1, -94), BackgroundColor3 = C.panel, BorderSizePixel = 0}, main)
round(nav, 12)
local navLayout = make("UIListLayout", {Padding = UDim.new(0, 7), SortOrder = Enum.SortOrder.LayoutOrder}, nav)
make("UIPadding", {PaddingTop = UDim.new(0, 12), PaddingLeft = UDim.new(0, 9), PaddingRight = UDim.new(0, 9)}, nav)

local area = make("Frame", {Position = UDim2.fromOffset(158, 80), Size = UDim2.new(1, -172, 1, -94), BackgroundTransparency = 1}, main)
local pages = {}
local function page(name)
    local p = make("ScrollingFrame", {
        Name = name, Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1,
        BorderSizePixel = 0, ScrollBarThickness = 3, ScrollBarImageColor3 = C.accent,
        CanvasSize = UDim2.new(), Visible = false,
    }, area)
    local l = make("UIListLayout", {Padding = UDim.new(0, 9), SortOrder = Enum.SortOrder.LayoutOrder}, p)
    make("UIPadding", {PaddingRight = UDim.new(0, 5), PaddingBottom = UDim.new(0, 8)}, p)
    l:GetPropertyChangedSignal("AbsoluteContentSize"):Connect(function()
        p.CanvasSize = UDim2.fromOffset(0, l.AbsoluteContentSize.Y + 10)
    end)
    pages[name] = p
    return p
end
local toolsPage = page("Tools")
local aimPage = page("Aim")
local playersPage = page("Players")

local navButtons = {}
local function navButton(name, glyph, order)
    local b = make("TextButton", {
        Size = UDim2.new(1, 0, 0, 42), BackgroundColor3 = C.panel,
        Text = glyph .. "     " .. name, TextColor3 = C.muted,
        TextSize = 11, Font = Enum.Font.GothamSemibold, AutoButtonColor = false,
        LayoutOrder = order,
    }, nav)
    round(b, 9)
    navButtons[name] = b
    return b
end
local bTools = navButton("TOOLS", "⌘", 1)
local bAim = navButton("AIM SETTINGS", "◎", 2)
local bPlayers = navButton("PLAYERS", "♙", 3)

local function show(name)
    for n, p in pairs(pages) do p.Visible = n == name end
    for n, b in pairs(navButtons) do
        local active = n == name
        tw(b, .15, {BackgroundColor3 = active and C.accentDark or C.panel, TextColor3 = active and C.white or C.muted})
    end
end
bTools.Activated:Connect(function() show("Tools") end)
bAim.Activated:Connect(function() show("Aim") end)
bPlayers.Activated:Connect(function() show("Players"); end)

local function heading(parent, title, sub)
    local f = make("Frame", {Size = UDim2.new(1, -4, 0, 44), BackgroundTransparency = 1}, parent)
    label(f, title, 14, UDim2.new(), Enum.Font.GothamBold, C.white).Size = UDim2.new(1, 0, 0, 22)
    label(f, sub, 9, UDim2.fromOffset(0, 23), Enum.Font.Gotham, C.muted).Size = UDim2.new(1, 0, 0, 15)
end
local function toggle(parent, title, desc, glyph, initial, callback)
    local card = make("Frame", {Size = UDim2.new(1, -4, 0, 62), BackgroundColor3 = C.card, BorderSizePixel = 0}, parent)
    round(card, 11); stroke(card, C.line, .55, 1)
    local ico = make("Frame", {Position = UDim2.fromOffset(10, 11), Size = UDim2.fromOffset(39, 39), BackgroundColor3 = C.panel, BorderSizePixel = 0}, card)
    round(ico, 10)
    label(ico, glyph, 17, UDim2.new(), Enum.Font.GothamBold, C.accent, Enum.TextXAlignment.Center).Size = UDim2.fromScale(1, 1)
    label(card, title, 11, UDim2.fromOffset(59, 12), Enum.Font.GothamBold, C.white).Size = UDim2.new(1, -120, 0, 18)
    label(card, desc, 9, UDim2.fromOffset(59, 33), Enum.Font.Gotham, C.muted).Size = UDim2.new(1, -120, 0, 15)
    local btn = make("TextButton", {AnchorPoint = Vector2.new(1, .5), Position = UDim2.new(1, -12, .5, 0), Size = UDim2.fromOffset(45, 25), BackgroundColor3 = initial and C.accentDark or C.panel, Text = "", AutoButtonColor = false}, card)
    round(btn, 20)
    local dot = make("Frame", {Position = initial and UDim2.new(1, -21, 0, 4) or UDim2.fromOffset(4, 4), Size = UDim2.fromOffset(17, 17), BackgroundColor3 = C.white, BorderSizePixel = 0}, btn)
    round(dot, 20)
    local value = initial
    local function set(v)
        value = v
        tw(btn, .16, {BackgroundColor3 = v and C.accentDark or C.panel})
        tw(dot, .16, {Position = v and UDim2.new(1, -21, 0, 4) or UDim2.fromOffset(4, 4)})
        callback(v)
    end
    btn.Activated:Connect(function() set(not value) end)
    return set
end

heading(toolsPage, "DEVELOPER TOOLS", "Local utilities for your own Roblox experience")
toggle(toolsPage, "Speed Boost", "Set your test character speed to 24", "➤", false, function(on)
    cfg.speed = on
    local h = player.Character and player.Character:FindFirstChildOfClass("Humanoid")
    if h then h.WalkSpeed = on and 24 or normalSpeed end
end)
toggle(toolsPage, "Player ESP", "Highlight other players in your private test", "◉", false, function(on)
    cfg.esp = on
    for _, plr in ipairs(Players:GetPlayers()) do
        if plr ~= player and plr.Character then
            if on then
                if not highlights[plr] then
                    local hi = Instance.new("Highlight")
                    hi.Name = "RostislavTestHighlight"
                    hi.FillColor = C.accent
                    hi.OutlineColor = C.white
                    hi.FillTransparency = .78
                    hi.DepthMode = Enum.HighlightDepthMode.AlwaysOnTop
                    hi.Adornee = plr.Character
                    hi.Parent = gui
                    highlights[plr] = hi
                else
                    highlights[plr].Adornee = plr.Character
                end
            elseif highlights[plr] then
                highlights[plr]:Destroy()
                highlights[plr] = nil
            end
        end
    end
end)
heading(aimPage, "AIM ASSIST", "NPC training only — add the AimDummy tag in Studio")
toggle(aimPage, "Enable Aim Assist", "Smoothly track a tagged training NPC", "⌖", false, function(on) cfg.aim = on end)

local function slider(parent, title, minVal, maxVal, initial, suffix, callback)
    local card = make("Frame", {Size = UDim2.new(1, -4, 0, 65), BackgroundColor3 = C.card, BorderSizePixel = 0}, parent)
    round(card, 11); stroke(card, C.line, .55, 1)
    local valueText = label(card, title .. "  •  " .. tostring(initial) .. suffix, 10, UDim2.fromOffset(12, 9), Enum.Font.GothamSemibold, C.white)
    valueText.Size = UDim2.new(1, -24, 0, 17)
    local bar = make("Frame", {Position = UDim2.fromOffset(12, 39), Size = UDim2.new(1, -24, 0, 6), BackgroundColor3 = C.panel, BorderSizePixel = 0}, card)
    round(bar, 8)
    local fill = make("Frame", {Size = UDim2.new((initial-minVal)/(maxVal-minVal), 0, 1, 0), BackgroundColor3 = C.accent, BorderSizePixel = 0}, bar)
    round(fill, 8)
    local knob = make("Frame", {AnchorPoint = Vector2.new(.5, .5), Position = UDim2.new((initial-minVal)/(maxVal-minVal), 0, .5, 0), Size = UDim2.fromOffset(13, 13), BackgroundColor3 = C.white, BorderSizePixel = 0}, bar)
    round(knob, 20)
    local dragging = false
    local function setFromX(x)
        local alpha = math.clamp((x - bar.AbsolutePosition.X) / bar.AbsoluteSize.X, 0, 1)
        local val = math.floor(minVal + (maxVal-minVal)*alpha + .5)
        local a = (val-minVal)/(maxVal-minVal)
        fill.Size = UDim2.new(a, 0, 1, 0)
        knob.Position = UDim2.new(a, 0, .5, 0)
        valueText.Text = title .. "  •  " .. tostring(val) .. suffix
        callback(val)
    end
    bar.InputBegan:Connect(function(input)
        if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
            dragging = true; setFromX(input.Position.X)
        end
    end)
    UserInputService.InputChanged:Connect(function(input)
        if dragging and (input.UserInputType == Enum.UserInputType.MouseMovement or input.UserInputType == Enum.UserInputType.Touch) then setFromX(input.Position.X) end
    end)
    UserInputService.InputEnded:Connect(function(input)
        if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then dragging = false end
    end)
end

slider(aimPage, "FOV RADIUS", 60, 360, cfg.fov, " px", function(v)
    cfg.fov = v
    fovCircle.Size = UDim2.fromOffset(v*2, v*2)
end)
slider(aimPage, "SMOOTHNESS", 5, 40, math.floor(cfg.smooth*100), "%", function(v) cfg.smooth = v/100 end)
slider(aimPage, "MAX DISTANCE", 50, 1000, cfg.maxDistance, " studs", function(v) cfg.maxDistance = v end)

local circleToggle
circleToggle = toggle(aimPage, "Show FOV Circle", "Show or hide the on-screen radius ring", "◯", true, function(on)
    fovCircle.Visible = on
end)

heading(playersPage, "PLAYERS", "Refreshes automatically when players join or leave")
local listFrame = make("Frame", {Size = UDim2.new(1, -4, 0, 1), BackgroundTransparency = 1}, playersPage)
local listLayout = make("UIListLayout", {Padding = UDim.new(0, 7), SortOrder = Enum.SortOrder.LayoutOrder}, listFrame)
local function refreshPlayers()
    for _, child in ipairs(listFrame:GetChildren()) do if child:IsA("Frame") then child:Destroy() end end
    for _, plr in ipairs(Players:GetPlayers()) do
        local row = make("Frame", {Size = UDim2.new(1, 0, 0, 40), BackgroundColor3 = C.card, BorderSizePixel = 0}, listFrame)
        round(row, 9)
        label(row, (plr == player and "YOU  /  " or "PLAYER  /  ") .. plr.DisplayName .. "  @" .. plr.Name, 10, UDim2.fromOffset(11, 0), Enum.Font.GothamMedium, C.white).Size = UDim2.new(1, -20, 1, 0)
    end
    task.defer(function() listFrame.Size = UDim2.new(1, -4, 0, listLayout.AbsoluteContentSize.Y) end)
end
refreshPlayers()
Players.PlayerAdded:Connect(refreshPlayers)
Players.PlayerRemoving:Connect(function(plr)
    if highlights[plr] then highlights[plr]:Destroy(); highlights[plr] = nil end
    refreshPlayers()
end)

player.CharacterAdded:Connect(function(char)
    local hum = char:WaitForChild("Humanoid", 8)
    if hum and cfg.speed then hum.WalkSpeed = 24 end
    task.wait(.2)
    if cfg.esp then
        for _, plr in ipairs(Players:GetPlayers()) do
            if plr ~= player and plr.Character and highlights[plr] then highlights[plr].Adornee = plr.Character end
        end
    end
end)

local function nearestDummy()
    local cam = Workspace.CurrentCamera
    if not cam then return nil end
    local best, bestPixels = nil, cfg.fov
    local center = cam.ViewportSize / 2
    local myRoot = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
    for _, model in ipairs(CollectionService:GetTagged("AimDummy")) do
        if model:IsA("Model") then
            local hum = model:FindFirstChildOfClass("Humanoid")
            local part = model:FindFirstChild("Head") or model:FindFirstChild("HumanoidRootPart")
            if hum and hum.Health > 0 and part and part:IsA("BasePart") then
                local withinWorldRange = not myRoot or (part.Position - myRoot.Position).Magnitude <= cfg.maxDistance
                local point, visible = cam:WorldToViewportPoint(part.Position)
                if withinWorldRange and visible then
                    local pixels = (Vector2.new(point.X, point.Y) - center).Magnitude
                    if pixels <= bestPixels then bestPixels, best = pixels, part end
                end
            end
        end
    end
    return best
end

local renderConnection = RunService.RenderStepped:Connect(function()
    if not alive or not cfg.aim then return end
    local cam = Workspace.CurrentCamera
    local target = nearestDummy()
    if cam and target then
        cam.CFrame = cam.CFrame:Lerp(CFrame.lookAt(cam.CFrame.Position, target.Position), cfg.smooth)
    end
end)

local minimized = false
minBtn.Activated:Connect(function()
    minimized = not minimized
    nav.Visible = not minimized
    area.Visible = not minimized
    tw(main, .22, {Size = UDim2.fromOffset(520, minimized and 66 or 430)})
    minBtn.Text = minimized and "+" or "—"
end)
closeBtn.Activated:Connect(function()
    alive = false
    renderConnection:Disconnect()
    for _, hi in pairs(highlights) do hi:Destroy() end
    tw(main, .18, {Size = UDim2.fromOffset(0, 0)})
    task.delay(.2, function() gui:Destroy() end)
end)

-- Drag by header; works with mouse and touch.
local dragging, dragStart, startPos = false, nil, nil
top.InputBegan:Connect(function(input)
    if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
        dragging, dragStart, startPos = true, input.Position, main.Position
    end
end)
UserInputService.InputChanged:Connect(function(input)
    if dragging and (input.UserInputType == Enum.UserInputType.MouseMovement or input.UserInputType == Enum.UserInputType.Touch) then
        local delta = input.Position - dragStart
        main.Position = UDim2.new(startPos.X.Scale, startPos.X.Offset + delta.X, startPos.Y.Scale, startPos.Y.Offset + delta.Y)
    end
end)
UserInputService.InputEnded:Connect(function(input)
    if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then dragging = false end
end)

show("Tools")
main.Size = UDim2.fromOffset(490, 400)
tw(main, .3, {Size = UDim2.fromOffset(520, 430)}, Enum.EasingStyle.Back)
