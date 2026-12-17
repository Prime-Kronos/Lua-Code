--[[
ROSTISLAV BLACK PRO V3
Install: StarterPlayer > StarterPlayerScripts > LocalScript.
For your own Roblox experience only. Aim targets NPCs tagged "AimDummy".
The server guard is a separate Script in ServerScriptService.
]]
local Players = game:GetService("Players")
local TweenService = game:GetService("TweenService")
local UserInputService = game:GetService("UserInputService")
local RunService = game:GetService("RunService")
local CollectionService = game:GetService("CollectionService")
local Workspace = game:GetService("Workspace")

local player = Players.LocalPlayer
local guiParent = player:WaitForChild("PlayerGui")
local old = guiParent:FindFirstChild("RostislavV3")
if old then old:Destroy() end

local C = {
    bg = Color3.fromRGB(10, 11, 15), panel = Color3.fromRGB(17, 19, 25),
    card = Color3.fromRGB(24, 27, 35), line = Color3.fromRGB(43, 47, 59),
    text = Color3.fromRGB(242, 244, 249), muted = Color3.fromRGB(139, 146, 161),
    accent = Color3.fromRGB(157, 128, 255), accent2 = Color3.fromRGB(93, 69, 163),
    green = Color3.fromRGB(91, 220, 157), red = Color3.fromRGB(235, 91, 108)
}
local cfg = {speed=false, esp=false, aim=false, fov=true, radius=150, smooth=16, maxDistance=350, speedValue=24}
local highlights = {}
local alive = true
local normalSpeed = 16

local function make(class, props, parent)
    local obj = Instance.new(class)
    for k,v in pairs(props or {}) do obj[k] = v end
    obj.Parent = parent
    return obj
end
local function corner(obj, px)
    make("UICorner", {CornerRadius=UDim.new(0,px or 9)}, obj)
end
local function outline(obj, transparency)
    make("UIStroke", {Color=C.line, Transparency=transparency or .25, Thickness=1}, obj)
end
local function tween(obj, duration, props)
    local t = TweenService:Create(obj, TweenInfo.new(duration, Enum.EasingStyle.Quart, Enum.EasingDirection.Out), props)
    t:Play()
    return t
end
local function text(parent, value, size, color, font)
    return make("TextLabel", {
        BackgroundTransparency=1, Text=value, TextSize=size or 11,
        TextColor3=color or C.text, Font=font or Enum.Font.Gotham,
        TextXAlignment=Enum.TextXAlignment.Left, TextYAlignment=Enum.TextYAlignment.Center
    }, parent)
end

local gui = make("ScreenGui", {Name="RostislavV3", ResetOnSpawn=false, IgnoreGuiInset=true, ZIndexBehavior=Enum.ZIndexBehavior.Sibling}, guiParent)
local scale = make("UIScale", {Scale=1}, gui)
local function updateScale()
    local cam = Workspace.CurrentCamera
    if cam then scale.Scale = math.clamp(math.min(cam.ViewportSize.X/390, cam.ViewportSize.Y/470), .72, 1) end
end
updateScale()
if Workspace.CurrentCamera then Workspace.CurrentCamera:GetPropertyChangedSignal("ViewportSize"):Connect(updateScale) end

local main = make("Frame", {
    Name="Main", AnchorPoint=Vector2.new(.5,.5), Position=UDim2.fromScale(.5,.5),
    Size=UDim2.fromOffset(360,310), BackgroundColor3=C.bg, BorderSizePixel=0, ClipsDescendants=true
}, gui)
corner(main,15); outline(main,.05)

local top = make("Frame", {Size=UDim2.new(1,0,0,52), BackgroundColor3=C.panel, BorderSizePixel=0}, main)
local logo = make("Frame", {Position=UDim2.fromOffset(12,10), Size=UDim2.fromOffset(32,32), BackgroundColor3=C.accent, BorderSizePixel=0}, top)
corner(logo,10)
-- Geometric monogram, drawn from UI frames (no external icon dependency).
make("Frame",{Position=UDim2.fromOffset(9,7),Size=UDim2.fromOffset(5,18),BackgroundColor3=C.bg,BorderSizePixel=0},logo)
make("Frame",{Position=UDim2.fromOffset(9,7),Size=UDim2.fromOffset(15,5),BackgroundColor3=C.bg,BorderSizePixel=0},logo)
make("Frame",{Position=UDim2.fromOffset(9,20),Size=UDim2.fromOffset(15,5),BackgroundColor3=C.bg,BorderSizePixel=0},logo)
local brand = text(top,"ROSTISLAV",13,C.text,Enum.Font.GothamBold)
brand.Position=UDim2.fromOffset(53,7); brand.Size=UDim2.fromOffset(150,18)
local version = text(top,"BLACK PRO  /  V3.0",8,C.muted,Enum.Font.GothamMedium)
version.Position=UDim2.fromOffset(54,26); version.Size=UDim2.fromOffset(150,13)
local status = text(top,"● READY",8,C.green,Enum.Font.GothamBold)
status.TextXAlignment=Enum.TextXAlignment.Right; status.Position=UDim2.new(1,-88,0,17); status.Size=UDim2.fromOffset(54,18)
local minBtn = make("TextButton",{Position=UDim2.new(1,-57,0,12),Size=UDim2.fromOffset(20,27),BackgroundColor3=C.card,Text="–",TextColor3=C.text,TextSize=15,Font=Enum.Font.GothamBold,AutoButtonColor=false},top)
corner(minBtn,7)
local closeBtn = make("TextButton",{Position=UDim2.new(1,-31,0,12),Size=UDim2.fromOffset(20,27),BackgroundColor3=Color3.fromRGB(57,29,37),Text="×",TextColor3=C.text,TextSize=15,Font=Enum.Font.GothamBold,AutoButtonColor=false},top)
corner(closeBtn,7)

local nav = make("Frame",{Position=UDim2.fromOffset(10,62),Size=UDim2.new(0,91,1,-72),BackgroundColor3=C.panel,BorderSizePixel=0},main)
corner(nav,11)
local navLayout=make("UIListLayout",{Padding=UDim.new(0,6),SortOrder=Enum.SortOrder.LayoutOrder},nav)
make("UIPadding",{PaddingTop=UDim.new(0,8),PaddingLeft=UDim.new(0,7),PaddingRight=UDim.new(0,7)},nav)
local content=make("Frame",{Position=UDim2.fromOffset(110,62),Size=UDim2.new(1,-120,1,-72),BackgroundTransparency=1},main)
local pages, navButtons={},{}
local function makePage(name)
    local p=make("ScrollingFrame",{Name=name,Size=UDim2.fromScale(1,1),BackgroundTransparency=1,BorderSizePixel=0,ScrollBarThickness=2,ScrollBarImageColor3=C.accent,CanvasSize=UDim2.new(),Visible=false},content)
    local layout=make("UIListLayout",{Padding=UDim.new(0,7),SortOrder=Enum.SortOrder.LayoutOrder},p)
    make("UIPadding",{PaddingBottom=UDim.new(0,5),PaddingRight=UDim.new(0,3)},p)
    layout:GetPropertyChangedSignal("AbsoluteContentSize"):Connect(function() p.CanvasSize=UDim2.fromOffset(0,layout.AbsoluteContentSize.Y+8) end)
    pages[name]=p
    return p
end
local pagePlayer=makePage("PLAYER")
local pageVisual=makePage("VISUALS")
local pageAim=makePage("AIM")
local pageSettings=makePage("SETTINGS")

local function selectPage(name)
    for n,p in pairs(pages) do p.Visible=(n==name) end
    for n,b in pairs(navButtons) do
        local active=n==name
        tween(b,.12,{BackgroundColor3=active and C.accent2 or C.panel,TextColor3=active and C.text or C.muted})
    end
end
local function navButton(name, icon, order)
    local b=make("TextButton",{Size=UDim2.new(1,0,0,37),BackgroundColor3=C.panel,Text=icon.."  "..name,TextColor3=C.muted,TextSize=9,Font=Enum.Font.GothamBold,AutoButtonColor=false,LayoutOrder=order},nav)
    corner(b,8); navButtons[name]=b
    b.Activated:Connect(function() selectPage(name) end)
end
navButton("PLAYER","◇",1); navButton("VISUALS","◈",2); navButton("AIM","◎",3); navButton("SETTINGS","⚙",4)

local function heading(parent,title,subtitle)
    local h=make("Frame",{Size=UDim2.new(1,-3,0,35),BackgroundTransparency=1},parent)
    local a=text(h,title,12,C.text,Enum.Font.GothamBold); a.Size=UDim2.new(1,0,0,17)
    local b=text(h,subtitle,8,C.muted); b.Position=UDim2.fromOffset(0,18); b.Size=UDim2.new(1,0,0,13)
end
local function toggle(parent,title,desc,initial,callback)
    local row=make("Frame",{Size=UDim2.new(1,-3,0,52),BackgroundColor3=C.card,BorderSizePixel=0},parent)
    corner(row,9); outline(row,.55)
    local t=text(row,title,10,C.text,Enum.Font.GothamSemibold); t.Position=UDim2.fromOffset(10,7); t.Size=UDim2.new(1,-68,0,16)
    local d=text(row,desc,8,C.muted); d.Position=UDim2.fromOffset(10,25); d.Size=UDim2.new(1,-68,0,14)
    local button=make("TextButton",{AnchorPoint=Vector2.new(1,.5),Position=UDim2.new(1,-9,.5,0),Size=UDim2.fromOffset(39,22),BackgroundColor3=initial and C.accent2 or C.panel,Text="",AutoButtonColor=false},row)
    corner(button,20)
    local dot=make("Frame",{Position=initial and UDim2.new(1,-18,0,3) or UDim2.fromOffset(3,3),Size=UDim2.fromOffset(16,16),BackgroundColor3=C.text,BorderSizePixel=0},button); corner(dot,20)
    local value=initial
    local function set(v)
        value=v
        tween(button,.13,{BackgroundColor3=v and C.accent2 or C.panel})
        tween(dot,.13,{Position=v and UDim2.new(1,-18,0,3) or UDim2.fromOffset(3,3)})
        callback(v)
    end
    button.Activated:Connect(function() set(not value) end)
    return set
end
local function slider(parent,title,minV,maxV,start,suffix,callback)
    local row=make("Frame",{Size=UDim2.new(1,-3,0,57),BackgroundColor3=C.card,BorderSizePixel=0},parent)
    corner(row,9); outline(row,.55)
    local val=text(row,title.."  ·  "..start..suffix,9,C.text,Enum.Font.GothamSemibold)
    val.Position=UDim2.fromOffset(10,6); val.Size=UDim2.new(1,-20,0,16)
    local bar=make("Frame",{Position=UDim2.fromOffset(10,35),Size=UDim2.new(1,-20,0,5),BackgroundColor3=C.panel,BorderSizePixel=0},row); corner(bar,8)
    local alpha=(start-minV)/(maxV-minV)
    local fill=make("Frame",{Size=UDim2.new(alpha,0,1,0),BackgroundColor3=C.accent,BorderSizePixel=0},bar); corner(fill,8)
    local knob=make("Frame",{AnchorPoint=Vector2.new(.5,.5),Position=UDim2.new(alpha,0,.5,0),Size=UDim2.fromOffset(11,11),BackgroundColor3=C.text,BorderSizePixel=0},bar); corner(knob,9)
    local dragging=false
    local function update(x)
        local a=math.clamp((x-bar.AbsolutePosition.X)/bar.AbsoluteSize.X,0,1)
        local n=math.floor(minV+(maxV-minV)*a+.5)
        a=(n-minV)/(maxV-minV)
        fill.Size=UDim2.new(a,0,1,0); knob.Position=UDim2.new(a,0,.5,0)
        val.Text=title.."  ·  "..n..suffix; callback(n)
    end
    bar.InputBegan:Connect(function(i) if i.UserInputType==Enum.UserInputType.MouseButton1 or i.UserInputType==Enum.UserInputType.Touch then dragging=true; update(i.Position.X) end end)
    UserInputService.InputChanged:Connect(function(i) if dragging and (i.UserInputType==Enum.UserInputType.MouseMovement or i.UserInputType==Enum.UserInputType.Touch) then update(i.Position.X) end end)
    UserInputService.InputEnded:Connect(function(i) if i.UserInputType==Enum.UserInputType.MouseButton1 or i.UserInputType==Enum.UserInputType.Touch then dragging=false end end)
end

heading(pagePlayer,"PLAYER","Local testing controls for this experience")
toggle(pagePlayer,"Speed setting","Set your test WalkSpeed",false,function(on)
    cfg.speed=on
    local hum=player.Character and player.Character:FindFirstChildOfClass("Humanoid")
    if hum then hum.WalkSpeed=on and cfg.speedValue or normalSpeed end
end)
slider(pagePlayer,"TEST SPEED",16,24,cfg.speedValue,"",function(v)
    cfg.speedValue=v
    if cfg.speed then local hum=player.Character and player.Character:FindFirstChildOfClass("Humanoid"); if hum then hum.WalkSpeed=v end end
end)
heading(pageVisual,"VISUALS","Private experience debugging")
toggle(pageVisual,"Player highlights","Highlight other players in this test",false,function(on)
    cfg.esp=on
    for _,plr in ipairs(Players:GetPlayers()) do
        if plr~=player and plr.Character then
            if on then
                local hi=highlights[plr]
                if not hi then hi=Instance.new("Highlight"); hi.Name="RostislavDebugHighlight"; hi.FillColor=C.accent; hi.OutlineColor=C.text; hi.FillTransparency=.8; hi.Parent=gui; highlights[plr]=hi end
                hi.Adornee=plr.Character
            elseif highlights[plr] then highlights[plr]:Destroy(); highlights[plr]=nil end
        end
    end
end)
local fovCircle=make("Frame",{Name="TrainingFOV",AnchorPoint=Vector2.new(.5,.5),Position=UDim2.fromScale(.5,.5),Size=UDim2.fromOffset(cfg.radius*2,cfg.radius*2),BackgroundTransparency=1,Visible=true,ZIndex=2},gui)
corner(fovCircle,1000)
make("UIStroke",{Color=C.accent,Thickness=1.4,Transparency=.2},fovCircle)
heading(pageAim,"AIM TRAINING","Targets NPCs tagged AimDummy only")
toggle(pageAim,"Aim assist","Camera tracking for tagged training NPCs",false,function(on) cfg.aim=on end)
toggle(pageAim,"FOV ring","Show training radius",true,function(on) cfg.fov=on; fovCircle.Visible=on end)
slider(pageAim,"RADIUS",60,300,cfg.radius," px",function(v) cfg.radius=v; fovCircle.Size=UDim2.fromOffset(v*2,v*2) end)
slider(pageAim,"SMOOTHING",5,40,cfg.smooth,"%",function(v) cfg.smooth=v end)
slider(pageAim,"MAX RANGE",50,800,cfg.maxDistance," studs",function(v) cfg.maxDistance=v end)
heading(pageSettings,"SETTINGS","Panel and runtime information")
local info=make("Frame",{Size=UDim2.new(1,-3,0,54),BackgroundColor3=C.card,BorderSizePixel=0},pageSettings); corner(info,9)
local infoText=text(info,"V3.0  ·  CLIENT PANEL\nAim target filter: CollectionService tag AimDummy",8,C.muted)
infoText.Position=UDim2.fromOffset(10,5); infoText.Size=UDim2.new(1,-18,1,-10); infoText.TextYAlignment=Enum.TextYAlignment.Center

local function refreshPlayers()
    for _,obj in ipairs(pageSettings:GetChildren()) do if obj.Name=="PlayerRow" then obj:Destroy() end end
    for _,plr in ipairs(Players:GetPlayers()) do
        local r=make("Frame",{Name="PlayerRow",Size=UDim2.new(1,-3,0,30),BackgroundColor3=C.card,BorderSizePixel=0},pageSettings); corner(r,7)
        local l=text(r,(plr==player and "YOU  ·  " or "PLAYER  ·  ")..plr.DisplayName.."  @"..plr.Name,8,C.text)
        l.Position=UDim2.fromOffset(9,0); l.Size=UDim2.new(1,-15,1,0)
    end
end
refreshPlayers()
Players.PlayerAdded:Connect(refreshPlayers)
Players.PlayerRemoving:Connect(function(plr)
    if highlights[plr] then highlights[plr]:Destroy(); highlights[plr]=nil end
    refreshPlayers()
end)
player.CharacterAdded:Connect(function(char)
    local hum=char:WaitForChild("Humanoid",8)
    if hum and cfg.speed then hum.WalkSpeed=cfg.speedValue end
    task.wait(.2)
    if cfg.esp then for plr,hi in pairs(highlights) do if plr.Character then hi.Adornee=plr.Character end end end
end)

local function nearestDummy()
    local cam=Workspace.CurrentCamera
    local root=player.Character and player.Character:FindFirstChild("HumanoidRootPart")
    if not cam then return nil end
    local center=cam.ViewportSize/2
    local best,bestPixels=nil,cfg.radius
    for _,model in ipairs(CollectionService:GetTagged("AimDummy")) do
        if model:IsA("Model") then
            local hum=model:FindFirstChildOfClass("Humanoid")
            local part=model:FindFirstChild("Head") or model:FindFirstChild("HumanoidRootPart")
            if hum and hum.Health>0 and part and part:IsA("BasePart") then
                local inRange=not root or (part.Position-root.Position).Magnitude<=cfg.maxDistance
                local point,visible=cam:WorldToViewportPoint(part.Position)
                if inRange and visible then
                    local pixels=(Vector2.new(point.X,point.Y)-center).Magnitude
                    if pixels<bestPixels then bestPixels=pixels; best=part end
                end
            end
        end
    end
    return best
end
local renderConn=RunService.RenderStepped:Connect(function()
    if not alive or not cfg.aim then return end
    local cam=Workspace.CurrentCamera
    local target=nearestDummy()
    if cam and target then cam.CFrame=cam.CFrame:Lerp(CFrame.lookAt(cam.CFrame.Position,target.Position),cfg.smooth/100) end
end)

local minimized=false
minBtn.Activated:Connect(function()
    minimized=not minimized
    nav.Visible=not minimized; content.Visible=not minimized
    tween(main,.18,{Size=UDim2.fromOffset(360,minimized and 52 or 310)})
    minBtn.Text=minimized and "+" or "–"
end)
local function cleanup()
    alive=false
    renderConn:Disconnect()
    for _,hi in pairs(highlights) do hi:Destroy() end
    gui:Destroy()
end
closeBtn.Activated:Connect(cleanup)

local dragging,dragStart,startPos=false,nil,nil
top.InputBegan:Connect(function(i)
    if i.UserInputType==Enum.UserInputType.MouseButton1 or i.UserInputType==Enum.UserInputType.Touch then
        dragging=true; dragStart=i.Position; startPos=main.Position
    end
end)
UserInputService.InputChanged:Connect(function(i)
    if dragging and (i.UserInputType==Enum.UserInputType.MouseMovement or i.UserInputType==Enum.UserInputType.Touch) then
        local d=i.Position-dragStart
        main.Position=UDim2.new(startPos.X.Scale,startPos.X.Offset+d.X,startPos.Y.Scale,startPos.Y.Offset+d.Y)
    end
end)
UserInputService.InputEnded:Connect(function(i)
    if i.UserInputType==Enum.UserInputType.MouseButton1 or i.UserInputType==Enum.UserInputType.Touch then dragging=false end
end)

-- ADMIN TOOLS (server-authorized; requires RostislavGuard.server.lua)
local adminPage = makePage("ADMIN")
navButton("ADMIN","♙",5)
heading(adminPage,"ADMIN CONTROL","Server-verified tools for your own experience")
local adminTarget = make("TextBox",{
    Size=UDim2.new(1,-3,0,34),BackgroundColor3=C.card,BorderSizePixel=0,
    PlaceholderText="Target username (blank = yourself)",Text="",TextColor3=C.text,
    PlaceholderColor3=C.muted,TextSize=9,Font=Enum.Font.Gotham,
    ClearTextOnFocus=false
},adminPage)
corner(adminTarget,8); outline(adminTarget,.55)
local adminStatus = make("TextLabel",{
    Size=UDim2.new(1,-3,0,30),BackgroundColor3=C.card,BorderSizePixel=0,
    Text="ADMIN API: waiting for server",TextColor3=C.muted,TextSize=8,
    Font=Enum.Font.Gotham,TextWrapped=true
},adminPage)
corner(adminStatus,8)
local adminRemote = game:GetService("ReplicatedStorage"):WaitForChild("RostislavAdminFunction",10)
local adminBroadcast = game:GetService("ReplicatedStorage"):WaitForChild("RostislavAdminEvent",10)
local function adminCall(action, value)
    if not adminRemote then adminStatus.Text="ADMIN API missing: install server guard"; return end
    local ok, result = pcall(function()
        return adminRemote:InvokeServer(action, adminTarget.Text, value)
    end)
    if ok and result then
        adminStatus.Text=tostring(result)
        adminStatus.TextColor3=C.green
    else
        adminStatus.Text="Denied / server unavailable"
        adminStatus.TextColor3=C.red
    end
end
local function adminButton(label, action, value)
    local b=make("TextButton",{
        Size=UDim2.new(1,-3,0,34),BackgroundColor3=C.card,BorderSizePixel=0,
        Text=label,TextColor3=C.text,TextSize=9,Font=Enum.Font.GothamBold,
        AutoButtonColor=false
    },adminPage)
    corner(b,8); outline(b,.55)
    b.Activated:Connect(function() adminCall(action,value) end)
end
adminButton("HEAL TARGET / SELF","Heal")
adminButton("TELEPORT TO TARGET","Goto")
adminButton("BRING TARGET TO ME","Bring")
adminButton("FREEZE TARGET","Freeze")
adminButton("UNFREEZE TARGET","Unfreeze")
local announceBox=make("TextBox",{
    Size=UDim2.new(1,-3,0,34),BackgroundColor3=C.card,BorderSizePixel=0,
    PlaceholderText="Announcement text",Text="",TextColor3=C.text,
    PlaceholderColor3=C.muted,TextSize=9,Font=Enum.Font.Gotham,
    ClearTextOnFocus=false
},adminPage)
corner(announceBox,8)
local announceButton=make("TextButton",{
    Size=UDim2.new(1,-3,0,34),BackgroundColor3=C.accent2,BorderSizePixel=0,
    Text="SEND SERVER ANNOUNCEMENT",TextColor3=C.text,TextSize=9,
    Font=Enum.Font.GothamBold,AutoButtonColor=false
},adminPage)
corner(announceButton,8)
announceButton.Activated:Connect(function()
    if adminRemote then
        local ok,res=pcall(function() return adminRemote:InvokeServer("Announce","",announceBox.Text) end)
        adminStatus.Text=ok and tostring(res) or "Announcement failed"
        adminStatus.TextColor3=ok and C.green or C.red
    end
end)
local auditButton=make("TextButton",{
    Size=UDim2.new(1,-3,0,34),BackgroundColor3=C.card,BorderSizePixel=0,
    Text="CHECK SECURITY AUDIT",TextColor3=C.text,TextSize=9,
    Font=Enum.Font.GothamBold,AutoButtonColor=false
},adminPage)
corner(auditButton,8)
auditButton.Activated:Connect(function() adminCall("Audit") end)
if adminBroadcast then
    adminBroadcast.OnClientEvent:Connect(function(message)
        local banner=make("TextLabel",{
            AnchorPoint=Vector2.new(.5,0),Position=UDim2.new(.5,0,0,35),
            Size=UDim2.new(.8,0,0,38),BackgroundColor3=C.panel,
            Text=tostring(message),TextColor3=C.text,TextSize=12,
            Font=Enum.Font.GothamBold,TextWrapped=true,ZIndex=20
        },gui)
        corner(banner,10); outline(banner,.1)
        task.delay(5,function() if banner.Parent then banner:Destroy() end end)
    end)
end
if adminRemote then adminStatus.Text="ADMIN API: connected (server checks permissions)"; adminStatus.TextColor3=C.green end

selectPage("PLAYER")
