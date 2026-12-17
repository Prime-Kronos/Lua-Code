-- ROSTISLAV MONITOR V2 — CLIENT DASHBOARD
-- Install as a LocalScript in StarterPlayer > StarterPlayerScripts.
-- Intended for your own Roblox experience. Client-only metrics are labeled as such.
-- Server-only security telemetry must be implemented and validated on the server.

local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local Stats = game:GetService("Stats")
local LogService = game:GetService("LogService")
local CollectionService = game:GetService("CollectionService")
local UserInputService = game:GetService("UserInputService")
local player = Players.LocalPlayer
local guiParent = player:WaitForChild("PlayerGui")

local old = guiParent:FindFirstChild("RostislavMonitorV2")
if old then old:Destroy() end

local T = {
    bg=Color3.fromRGB(12,11,17), panel=Color3.fromRGB(23,20,32),
    card=Color3.fromRGB(33,28,45), purple=Color3.fromRGB(145,95,255),
    green=Color3.fromRGB(70,220,135), red=Color3.fromRGB(255,105,115),
    white=Color3.fromRGB(245,242,255), muted=Color3.fromRGB(164,156,180),
    amber=Color3.fromRGB(255,190,90)
}
local gui=Instance.new("ScreenGui")
gui.Name="RostislavMonitorV2"; gui.ResetOnSpawn=false; gui.Parent=guiParent
local main=Instance.new("Frame")
main.Size=UDim2.fromOffset(460,500); main.Position=UDim2.new(0.5,-230,0.5,-250)
main.BackgroundColor3=T.bg; main.BorderSizePixel=0; main.Parent=gui
Instance.new("UICorner",main).CornerRadius=UDim.new(0,14)
local outline=Instance.new("UIStroke",main); outline.Color=T.purple; outline.Transparency=.25; outline.Thickness=1.5

local function label(parent,txt,pos,size,font,color)
 local x=Instance.new("TextLabel"); x.BackgroundTransparency=1; x.Position=pos; x.Size=size
 x.Font=font or Enum.Font.Gotham; x.Text=txt; x.TextColor3=color or T.white
 x.TextSize=12; x.TextXAlignment=Enum.TextXAlignment.Left; x.TextYAlignment=Enum.TextYAlignment.Center
 x.Parent=parent; return x
end
local header=Instance.new("Frame"); header.Size=UDim2.new(1,0,0,58); header.BackgroundColor3=T.panel; header.BorderSizePixel=0; header.Parent=main
Instance.new("UICorner",header).CornerRadius=UDim.new(0,14)
label(header,"ROSTISLAV  /  MONITOR V2",UDim2.fromOffset(15,7),UDim2.new(1,-65,0,24),Enum.Font.GothamBold,T.white).TextSize=16
label(header,"LIVE CLIENT TELEMETRY  •  OWN EXPERIENCE",UDim2.fromOffset(16,32),UDim2.new(1,-65,0,15),Enum.Font.Gotham, T.muted).TextSize=9
local close=Instance.new("TextButton"); close.Size=UDim2.fromOffset(30,30); close.Position=UDim2.new(1,-42,0,13); close.Text="×"; close.TextSize=20; close.Font=Enum.Font.GothamBold; close.TextColor3=T.white; close.BackgroundColor3=T.card; close.Parent=header
Instance.new("UICorner",close).CornerRadius=UDim.new(0,8); close.MouseButton1Click:Connect(function() gui:Destroy() end)

local tabbar=Instance.new("Frame"); tabbar.BackgroundTransparency=1; tabbar.Position=UDim2.fromOffset(12,68); tabbar.Size=UDim2.new(1,-24,0,34); tabbar.Parent=main
local content=Instance.new("ScrollingFrame"); content.Position=UDim2.fromOffset(12,110); content.Size=UDim2.new(1,-24,1,-122); content.BackgroundColor3=T.panel; content.BorderSizePixel=0; content.ScrollBarThickness=4; content.ScrollBarImageColor3=T.purple; content.AutomaticCanvasSize=Enum.AutomaticSize.Y; content.CanvasSize=UDim2.new(); content.Parent=main
Instance.new("UICorner",content).CornerRadius=UDim.new(0,10)
local pad=Instance.new("UIPadding",content); pad.PaddingTop=UDim.new(0,10); pad.PaddingLeft=UDim.new(0,10); pad.PaddingRight=UDim.new(0,10); pad.PaddingBottom=UDim.new(0,10)
local layout=Instance.new("UIListLayout",content); layout.Padding=UDim.new(0,7)

local function clear()
 for _,v in ipairs(content:GetChildren()) do if v~=layout and v~=pad then v:Destroy() end end
end
local function card(title,value,detail,color)
 local f=Instance.new("Frame"); f.Size=UDim2.new(1,-4,0,detail and 62 or 45); f.BackgroundColor3=T.card; f.BorderSizePixel=0; f.Parent=content; Instance.new("UICorner",f).CornerRadius=UDim.new(0,8)
 label(f,title:upper(),UDim2.fromOffset(10,4),UDim2.new(1,-20,0,15),Enum.Font.GothamBold,T.muted).TextSize=9
 label(f,tostring(value),UDim2.fromOffset(10,20),UDim2.new(1,-20,0,20),Enum.Font.GothamSemibold,color or T.white).TextSize=14
 if detail then label(f,detail,UDim2.fromOffset(10,41),UDim2.new(1,-20,0,15),Enum.Font.Gotham,T.muted).TextSize=9 end
end
local function button(txt,fn)
 local b=Instance.new("TextButton"); b.Size=UDim2.new(1,-4,0,32); b.BackgroundColor3=T.purple; b.BorderSizePixel=0; b.Text=txt; b.TextColor3=T.white; b.Font=Enum.Font.GothamBold; b.TextSize=11; b.Parent=content; Instance.new("UICorner",b).CornerRadius=UDim.new(0,8); b.MouseButton1Click:Connect(fn); return b
end

local errors={}
local maxErrors=80
LogService.MessageOut:Connect(function(msg,kind)
 table.insert(errors,{message=string.sub(tostring(msg),1,220),kind=tostring(kind):gsub("Enum.MessageType.",""),at=os.date("%H:%M:%S")})
 if #errors>maxErrors then table.remove(errors,1) end
end)

local function getPing()
 local ok,value=pcall(function()
  local network=Stats:FindFirstChild("Network")
  local serverStats=network and network:FindFirstChild("ServerStatsItem")
  local item=serverStats and serverStats:FindFirstChild("Data Ping")
  return item and item:GetValueString() or "Unavailable"
 end)
 return ok and value or "Unavailable"
end
local function getMemory()
 local ok,v=pcall(function() return math.floor(Stats:GetTotalMemoryUsageMb()) end)
 return ok and (tostring(v).." MB") or "Unavailable"
end
local fps=0
local frames=0
local last= os.clock()
RunService.RenderStepped:Connect(function()
 frames+=1
 local now=os.clock()
 if now-last>=1 then fps=math.floor(frames/(now-last)+.5); frames=0; last=now end
end)
local started=os.clock()
local function overview()
 clear()
 local char=player.Character; local hum=char and char:FindFirstChildOfClass("Humanoid")
 local root=char and char:FindFirstChild("HumanoidRootPart")
 card("Client FPS",fps,"Measured locally; may fluctuate",fps>=45 and T.green or T.amber)
 card("Network ping",getPing(),"Client-reported data ping; not server authority")
 card("Client memory",getMemory(),"Roblox client memory estimate")
 card("Local player",player.Name,"UserId: "..player.UserId)
 card("Character health",hum and (math.floor(hum.Health).."/"..math.floor(hum.MaxHealth)) or "Character unavailable","Client-observed character state")
 card("Position",root and tostring(root.Position) or "Unavailable","Local character coordinates")
 card("Players in server",#Players:GetPlayers(),"Visible to this client")
 card("Tagged NPCs",#CollectionService:GetTagged("NPC"),'Instances tagged "NPC"')
 card("Client errors / logs",#errors,"Captured since monitor opened")
 button("REFRESH SNAPSHOT",overview)
end
local function playerPage()
 clear()
 card("PLAYER LIST",#Players:GetPlayers(),"Client-visible players")
 for _,p in ipairs(Players:GetPlayers()) do
  local ch=p.Character; local h=ch and ch:FindFirstChildOfClass("Humanoid")
  card(p.DisplayName.."  (@"..p.Name..")",h and (math.floor(h.Health).."/"..math.floor(h.MaxHealth).." HP") or "Character unavailable","UserId: "..p.UserId,p==player and T.green or T.white)
 end
 button("REFRESH PLAYER LIST",playerPage)
end
local function npcPage()
 clear()
 local npcs=CollectionService:GetTagged("NPC")
 card("NPC REGISTRY",#npcs,'Tag NPC models with CollectionService tag "NPC"')
 for _,npc in ipairs(npcs) do
  if npc and npc.Parent then
   local h=npc:FindFirstChildOfClass("Humanoid")
   card(npc.Name,h and (math.floor(h.Health).."/"..math.floor(h.MaxHealth).." HP") or "No Humanoid",npc:GetFullName())
   button("HIGHLIGHT "..npc.Name,function()
    local oldH=gui:FindFirstChild("NPCDebugHighlight"); if oldH then oldH:Destroy() end
    local hi=Instance.new("Highlight"); hi.Name="NPCDebugHighlight"; hi.Adornee=npc; hi.FillColor=T.green; hi.OutlineColor=T.green; hi.FillTransparency=.8; hi.Parent=gui
   end)
  end
 end
 button("REFRESH NPCS",npcPage)
end
local function logPage()
 clear()
 card("CLIENT LOG BUFFER",#errors,"Local output only; not server logs")
 for i=#errors,math.max(1,#errors-49),-1 do
  local e=errors[i]; card(e.kind,e.message,e.at,e.kind:lower():find("error") and T.red or T.white)
 end
 button("CLEAR LOCAL LOGS",function() table.clear(errors); logPage() end)
 button("REFRESH LOGS",logPage)
end
local pages={OVERVIEW=overview,PLAYERS=playerPage,NPCS=npcPage,LOGS=logPage}
local names={"OVERVIEW","PLAYERS","NPCS","LOGS"}
for i,name in ipairs(names) do
 local b=Instance.new("TextButton"); b.Size=UDim2.new(.25,-5,1,0); b.Position=UDim2.new((i-1)*.25,(i-1)*5,0,0); b.BackgroundColor3=i==1 and T.purple or T.card; b.Text=name; b.TextColor3=T.white; b.Font=Enum.Font.GothamBold; b.TextSize=10; b.Parent=tabbar; Instance.new("UICorner",b).CornerRadius=UDim.new(0,7)
 b.MouseButton1Click:Connect(function()
  for _,obj in ipairs(tabbar:GetChildren()) do if obj:IsA("TextButton") then obj.BackgroundColor3=T.card end end
  b.BackgroundColor3=T.purple; pages[name]()
 end)
end

-- Drag panel
local dragging,dragStart,startPos
header.InputBegan:Connect(function(input)
 if input.UserInputType==Enum.UserInputType.MouseButton1 or input.UserInputType==Enum.UserInputType.Touch then
  dragging=true; dragStart=input.Position; startPos=main.Position
  input.Changed:Connect(function() if input.UserInputState==Enum.UserInputState.End then dragging=false end end)
 end
end)
UserInputService.InputChanged:Connect(function(input)
 if dragging and (input.UserInputType==Enum.UserInputType.MouseMovement or input.UserInputType==Enum.UserInputType.Touch) then
  local d=input.Position-dragStart
  main.Position=UDim2.new(startPos.X.Scale,startPos.X.Offset+d.X,startPos.Y.Scale,startPos.Y.Offset+d.Y)
 end
end)

overview()
print("[ROSTISLAV MONITOR V2] Client dashboard loaded.")
