local character = use("character")
wb.env({ sky = "#1d3a73", hemi = 0.85, sun = 0.45 })
local rig = wb.group()
wb.box(rig, 8, 0.5, 5, "#8c98a8", 0, -0.25, 0)
local worker = character.new(rig)
worker.g:pos(-2.3, 0, 0):rot(0, math.pi / 2.6, 0)
character.hammer(worker.ar):pos(0, -0.85, 0):rot(math.pi / 2, 0, 0)

local stack = {}
for i, c in ipairs({"#ff5a4d", "#ffbf1f", "#58b94a", "#2f7bff", "#ffffff"}) do
  local k = i - 1
  stack[i] = wb.box(rig, 2 - k * 0.2, 0.6, 2 - k * 0.2, c, 0.4, 0.3 + k * 0.6, 0)
end
local tools = {}
for i = 0, 8 do
  local g = wb.group(rig)
  if i % 3 == 0 then character.hammer(g)
  elseif i % 3 == 1 then
    wb.box(g, 0.25, 1.3, 0.2, "#d5dbe6")
    wb.box(g, 0.8, 0.3, 0.2, "#d5dbe6", 0, 0.7, 0)
    wb.box(g, 0.2, 0.35, 0.2, "#d5dbe6", -0.3, 0.95, 0)
    wb.box(g, 0.2, 0.35, 0.2, "#d5dbe6", 0.3, 0.95, 0)
  else
    wb.box(g, 0.8, 0.8, 0.8, ({"#ff5a4d", "#58b94a", "#ffbf1f"})[i // 3 + 1])
    wb.box(g, 0.45, 0.2, 0.45, "#ffffff", 0, 0.5, 0)
  end
  tools[i + 1] = g
end
wb.hud.panel("card", { x = 0.5, y = 0.8, w = 420, bg = "#ffffff" })
wb.hud.text("tip", { text = "Gathering parts", x = 0.5, y = 0.775, size = 26, color = "#17233b" })
wb.hud.bar("fill", { x = 0.5, y = 0.83, w = 370, value = 0, bg = "#c9d3e6" })

local progress = 0
local TIPS = { "Gathering parts", "Sharpening tools", "Opening Studio" }
wb.onUpdate(function(dt, t)
  local tall = wb.input.w / wb.input.h < 0.9
  wb.camera(0, 5, tall and 20 or 13, 0, 1, 0, 45)
  worker.ar:rot(-2.4 + math.abs(math.sin(t * 3)) ^ 3 * 1.5, 0, 0)
  for i, m in ipairs(stack) do
    local k = i - 1
    local p = (t * 1.2) % 7 - k
    m:show(wb.input.still or p > 0)
    m:pos(0.4, 0.3 + k * 0.6 + (wb.input.still and 0 or math.max(0, 1 - p) * 6), 0)
  end
  for i, g in ipairs(tools) do
    local k = i - 1
    local a = t * 0.5 + k * 0.698
    g:pos(math.cos(a) * 5, 2.6 + math.sin(a * 2 + k) * 0.8, math.sin(a) * 3 - 1):rot(a, a * 1.5, 0.5)
  end
  progress = (progress + dt) % 6
  local p = math.min(progress / 5, 1)
  wb.hud.set("fill", "value", p)
  wb.hud.set("tip", "text", TIPS[math.min(3, math.floor(p * 3) + 1)])
end)
