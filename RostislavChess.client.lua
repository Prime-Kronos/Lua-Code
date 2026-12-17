-- ROSTISLAV CHESS ASSISTANT V1
-- Install as a LocalScript in StarterPlayer > StarterPlayerScripts.
-- Your own chess game must provide ReplicatedStorage.ChessAssistantAPI (ModuleScript):
-- return {
--   GetLegalMoves = function() return {{from="e2", to="e4"}, ...} end,
--   GetPieceAt = function(squareName) return {Side="White", Piece="Pawn"} or nil end,
--   GetTurn = function() return "White" end
-- }
-- GetLegalMoves MUST return only legal moves for the current side.
-- This is a coaching aid for your own game, not a full chess rules engine.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local TweenService = game:GetService("TweenService")

local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")

local old = playerGui:FindFirstChild("RostislavChess")
if old then old:Destroy() end

local API
local apiModule = ReplicatedStorage:FindFirstChild("ChessAssistantAPI")
if apiModule and apiModule:IsA("ModuleScript") then
    local ok, result = pcall(require, apiModule)
    if ok and type(result) == "table" then API = result end
end

local C = {
    bg = Color3.fromRGB(13, 12, 18),
    panel = Color3.fromRGB(23, 20, 32),
    panel2 = Color3.fromRGB(32, 27, 44),
    purple = Color3.fromRGB(139, 92, 246),
    green = Color3.fromRGB(74, 222, 128),
    text = Color3.fromRGB(245, 243, 255),
    muted = Color3.fromRGB(165, 157, 181),
    red = Color3.fromRGB(248, 113, 113)
}

local gui = Instance.new("ScreenGui")
gui.Name = "RostislavChess"
gui.ResetOnSpawn = false
gui.IgnoreGuiInset = false
gui.Parent = playerGui

local main = Instance.new("Frame")
main.Name = "Main"
main.Size = UDim2.fromOffset(340, 360)
main.Position = UDim2.new(1, -360, 0.5, -180)
main.BackgroundColor3 = C.bg
main.BorderSizePixel = 0
main.Parent = gui
Instance.new("UICorner", main).CornerRadius = UDim.new(0, 14)
local stroke = Instance.new("UIStroke", main)
stroke.Color = C.purple
stroke.Transparency = 0.35
stroke.Thickness = 1.4

local scale = Instance.new("UIScale")
scale.Parent = main
local camera = workspace.CurrentCamera
local function resize()
    if camera then scale.Scale = math.clamp(camera.ViewportSize.X / 900, 0.72, 1) end
end
resize()
if camera then camera:GetPropertyChangedSignal("ViewportSize"):Connect(resize) end

local top = Instance.new("Frame")
top.Size = UDim2.new(1, 0, 0, 48)
top.BackgroundColor3 = C.panel
top.BorderSizePixel = 0
top.Parent = main
Instance.new("UICorner", top).CornerRadius = UDim.new(0, 14)

local title = Instance.new("TextLabel")
title.BackgroundTransparency = 1
title.Position = UDim2.fromOffset(14, 4)
title.Size = UDim2.new(1, -100, 0, 23)
title.Font = Enum.Font.GothamBold
title.Text = "ROSTISLAV  /  CHESS"
title.TextColor3 = C.text
title.TextSize = 15
title.TextXAlignment = Enum.TextXAlignment.Left
title.Parent = top

local subtitle = Instance.new("TextLabel")
subtitle.BackgroundTransparency = 1
subtitle.Position = UDim2.fromOffset(15, 26)
subtitle.Size = UDim2.new(1, -100, 0, 15)
subtitle.Font = Enum.Font.Gotham
subtitle.Text = "POSITION ANALYSIS"
subtitle.TextColor3 = C.muted
subtitle.TextSize = 9
subtitle.TextXAlignment = Enum.TextXAlignment.Left
subtitle.Parent = top

local hide = Instance.new("TextButton")
hide.Size = UDim2.fromOffset(30, 28)
hide.Position = UDim2.new(1, -40, 0, 10)
hide.BackgroundColor3 = C.panel2
hide.Text = "—"
hide.TextColor3 = C.text
hide.Font = Enum.Font.GothamBold
hide.TextSize = 16
hide.Parent = top
Instance.new("UICorner", hide).CornerRadius = UDim.new(0, 8)

local contentFrame = Instance.new("Frame")
contentFrame.BackgroundTransparency = 1
contentFrame.Position = UDim2.fromOffset(14, 60)
contentFrame.Size = UDim2.new(1, -28, 1, -74)
contentFrame.Parent = main

local status = Instance.new("TextLabel")
status.BackgroundTransparency = 1
status.Size = UDim2.new(1, 0, 0, 25)
status.Font = Enum.Font.Gotham
status.Text = API and "ENGINE CONNECTED" or "WAITING FOR CHESS API"
status.TextColor3 = API and C.green or C.red
status.TextSize = 11
status.TextXAlignment = Enum.TextXAlignment.Left
status.Parent = contentFrame

local moveCard = Instance.new("Frame")
moveCard.Position = UDim2.fromOffset(0, 34)
moveCard.Size = UDim2.new(1, 0, 0, 76)
moveCard.BackgroundColor3 = C.panel
moveCard.BorderSizePixel = 0
moveCard.Parent = contentFrame
Instance.new("UICorner", moveCard).CornerRadius = UDim.new(0, 10)

local moveLabel = Instance.new("TextLabel")
moveLabel.BackgroundTransparency = 1
moveLabel.Position = UDim2.fromOffset(12, 8)
moveLabel.Size = UDim2.new(1, -24, 0, 16)
moveLabel.Font = Enum.Font.GothamBold
moveLabel.Text = "RECOMMENDED MOVE"
moveLabel.TextColor3 = C.muted
moveLabel.TextSize = 10
moveLabel.TextXAlignment = Enum.TextXAlignment.Left
moveLabel.Parent = moveCard

local moveValue = Instance.new("TextLabel")
moveValue.BackgroundTransparency = 1
moveValue.Position = UDim2.fromOffset(12, 27)
moveValue.Size = UDim2.new(1, -24, 0, 34)
moveValue.Font = Enum.Font.GothamBold
moveValue.Text = "—  →  —"
moveValue.TextColor3 = C.green
moveValue.TextSize = 24
moveValue.TextXAlignment = Enum.TextXAlignment.Left
moveValue.Parent = moveCard

local eval = Instance.new("TextLabel")
eval.BackgroundTransparency = 1
eval.Position = UDim2.fromOffset(0, 120)
eval.Size = UDim2.new(1, 0, 0, 20)
eval.Font = Enum.Font.Gotham
eval.Text = "Evaluation: —"
eval.TextColor3 = C.text
eval.TextSize = 12
eval.TextXAlignment = Enum.TextXAlignment.Left
eval.Parent = contentFrame

local variants = Instance.new("TextLabel")
variants.BackgroundColor3 = C.panel
variants.BorderSizePixel = 0
variants.Position = UDim2.fromOffset(0, 148)
variants.Size = UDim2.new(1, 0, 0, 74)
variants.Font = Enum.Font.Code
variants.Text = "TOP LINES\n1. —\n2. —\n3. —"
variants.TextColor3 = C.muted
variants.TextSize = 12
variants.TextXAlignment = Enum.TextXAlignment.Left
variants.TextYAlignment = Enum.TextYAlignment.Top
variants.Parent = contentFrame
Instance.new("UICorner", variants).CornerRadius = UDim.new(0, 10)
local pad = Instance.new("UIPadding", variants)
pad.PaddingTop = UDim.new(0, 9)
pad.PaddingLeft = UDim.new(0, 12)

local analyze = Instance.new("TextButton")
analyze.Position = UDim2.fromOffset(0, 236)
analyze.Size = UDim2.new(1, 0, 0, 38)
analyze.BackgroundColor3 = C.purple
analyze.BorderSizePixel = 0
analyze.Text = "ANALYZE POSITION"
analyze.TextColor3 = Color3.new(1, 1, 1)
analyze.Font = Enum.Font.GothamBold
analyze.TextSize = 12
analyze.Parent = contentFrame
Instance.new("UICorner", analyze).CornerRadius = UDim.new(0, 9)

local clear = Instance.new("TextButton")
clear.Position = UDim2.fromOffset(0, 282)
clear.Size = UDim2.new(1, 0, 0, 30)
clear.BackgroundColor3 = C.panel2
clear.BorderSizePixel = 0
clear.Text = "CLEAR HIGHLIGHT"
clear.TextColor3 = C.text
clear.Font = Enum.Font.GothamBold
clear.TextSize = 10
clear.Parent = contentFrame
Instance.new("UICorner", clear).CornerRadius = UDim.new(0, 9)

local note = Instance.new("TextLabel")
note.BackgroundTransparency = 1
note.Position = UDim2.fromOffset(0, 318)
note.Size = UDim2.new(1, 0, 0, 20)
note.Font = Enum.Font.Gotham
note.Text = "Green = from / destination squares"
note.TextColor3 = C.muted
note.TextSize = 9
note.TextXAlignment = Enum.TextXAlignment.Left
note.Parent = contentFrame

-- Dragging
local dragging, dragStart, startPos
top.InputBegan:Connect(function(input)
    if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
        dragging = true
        dragStart = input.Position
        startPos = main.Position
        input.Changed:Connect(function()
            if input.UserInputState == Enum.UserInputState.End then dragging = false end
        end)
    end
end)
game:GetService("UserInputService").InputChanged:Connect(function(input)
    if dragging and (input.UserInputType == Enum.UserInputType.MouseMovement or input.UserInputType == Enum.UserInputType.Touch) then
        local delta = input.Position - dragStart
        main.Position = UDim2.new(startPos.X.Scale, startPos.X.Offset + delta.X, startPos.Y.Scale, startPos.Y.Offset + delta.Y)
    end
end)

local minimized = false
hide.MouseButton1Click:Connect(function()
    minimized = not minimized
    contentFrame.Visible = not minimized
    main.Size = minimized and UDim2.fromOffset(340, 48) or UDim2.fromOffset(340, 360)
    hide.Text = minimized and "+" or "—"
end)

local highlights = {}
local function clearHighlights()
    for _, h in ipairs(highlights) do
        if h and h.Parent then h:Destroy() end
    end
    table.clear(highlights)
end

local function getSquare(name)
    local board = workspace:FindFirstChild("ChessBoard")
    if not board then return nil end
    local square = board:FindFirstChild(name, true)
    if square and square:IsA("BasePart") then return square end
    return nil
end

local function highlightSquare(name)
    local square = getSquare(name)
    if not square then return false end
    local box = Instance.new("SelectionBox")
    box.Name = "RostislavChessHighlight"
    box.Adornee = square
    box.Color3 = C.green
    box.LineThickness = 0.08
    box.SurfaceColor3 = C.green
    box.SurfaceTransparency = 0.82
    box.Parent = square
    table.insert(highlights, box)
    return true
end

local pieceValue = {Pawn = 1, Knight = 3.1, Bishop = 3.3, Rook = 5, Queen = 9, King = 0}
local function scoreMove(move, side)
    local score = tonumber(move.score) or 0
    if not API or type(API.GetPieceAt) ~= "function" then return score end
    local ok, target = pcall(API.GetPieceAt, move.to)
    if ok and type(target) == "table" then
        local targetValue = pieceValue[target.Piece] or 0
        if target.Side ~= side then score += targetValue * 10 + 0.2 end
    end
    local file = string.byte(string.sub(move.to, 1, 1)) - 96
    local rank = tonumber(string.sub(move.to, 2, 2)) or 1
    if file and file >= 1 and file <= 8 then
        local center = 4.5 - (math.abs(file - 4.5) + math.abs(rank - 4.5)) / 2
        score += center * 0.12
    end
    if move.from and move.to then
        local fromFile = string.byte(string.sub(move.from, 1, 1)) or 0
        local toFile = string.byte(string.sub(move.to, 1, 1)) or 0
        local fromRank = tonumber(string.sub(move.from, 2, 2)) or 0
        if math.abs(toFile - fromFile) + math.abs(rank - fromRank) > 1 then score += 0.03 end
    end
    return score
end

local function analyze()
    if not API then
        status.Text = "API NOT FOUND — add ChessAssistantAPI"
        status.TextColor3 = C.red
        return
    end
    if type(API.GetLegalMoves) ~= "function" or type(API.GetTurn) ~= "function" then
        status.Text = "API ERROR — missing GetLegalMoves / GetTurn"
        status.TextColor3 = C.red
        return
    end
    local ok, moves = pcall(API.GetLegalMoves)
    if not ok or type(moves) ~= "table" or #moves == 0 then
        status.Text = ok and "NO LEGAL MOVES" or "COULD NOT READ POSITION"
        status.TextColor3 = C.red
        moveValue.Text = "—  →  —"
        variants.Text = "TOP LINES\nNo legal moves returned."
        clearHighlights()
        return
    end
    local turnOk, side = pcall(API.GetTurn)
    if not turnOk then side = "White" end
    local ranked = {}
    for _, move in ipairs(moves) do
        if type(move) == "table" and type(move.from) == "string" and type(move.to) == "string" then
            table.insert(ranked, {move = move, score = scoreMove(move, side)})
        end
    end
    table.sort(ranked, function(a, b) return a.score > b.score end)
    if #ranked == 0 then
        status.Text = "NO VALID MOVE DATA"
        status.TextColor3 = C.red
        return
    end
    local best = ranked[1]
    clearHighlights()
    local fromOk = highlightSquare(best.move.from)
    local toOk = highlightSquare(best.move.to)
    moveValue.Text = string.upper(best.move.from) .. "  →  " .. string.upper(best.move.to)
    eval.Text = string.format("Heuristic score: %+.2f", best.score)
    local lines = {"TOP CANDIDATES"}
    for i = 1, math.min(3, #ranked) do
        local m = ranked[i].move
        table.insert(lines, string.format("%d. %s → %s   %+.2f", i, m.from, m.to, ranked[i].score))
    end
    variants.Text = table.concat(lines, "\n")
    status.Text = (fromOk and toOk) and "ANALYSIS COMPLETE" or "MOVE FOUND — CHECK SQUARE NAMES"
    status.TextColor3 = (fromOk and toOk) and C.green or C.red
end

analyze.MouseButton1Click:Connect(analyze)
clear.MouseButton1Click:Connect(function()
    clearHighlights()
    status.Text = API and "HIGHLIGHTS CLEARED" or "WAITING FOR CHESS API"
    status.TextColor3 = API and C.green or C.red
end)

-- Re-analyze only when explicitly requested, avoiding unnecessary polling.
