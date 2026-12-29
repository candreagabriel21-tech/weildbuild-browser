-- 404: everything on the island holds still; only the clouds drift.
local character, nature, clouds = use("character"), use("nature"), use("clouds")
local R = wb.random
wb.env({ sky = "#8cc8ff", hemi = 0.85, sun = 0.45, shadow = 12, shadowRes = 1024 })
clouds(13, 0.7)
clouds(-16, 0.7)
local stage = wb.group():rot(0, -0.3, 0)
local function layer(top, bottom, h, sides, jitter, color, y)
  wb.mesh(stage, nature.cyl(top, bottom, h, sides, jitter), wb.mat(color, { rough = 0.95, flat = true }), 0, y, 0):size(1, 1, 0.85)
end
layer(4.3, 4.05, 0.45, 18, 0.07, "#62b447", -0.22)
layer(4, 3.2, 1, 18, 0.09, "#8a5a34", -0.9)
layer(3.3, 1.8, 1.3, 18, 0.16, "#76604e", -2)
layer(1.9, 0.15, 2.2, 11, 0.22, "#6c6b70", -3.7)
for _, a in ipairs({0.4, 2.2, 3.9, 5.3}) do
  wb.mesh(stage, wb.geo("dodeca", {0.6}, 0.2), wb.mat("#7c7a7e", { rough = 0.95, flat = true }), math.cos(a) * 2.9, -1.8, math.sin(a) * 2.4):size(0.9, 1.5, 0.9)
end
for i = 1, 26 do
  local a, r = R(0, 7), R(2.4, 3.8)
  nature.weed(stage, math.cos(a) * r, 0, math.sin(a) * r * 0.8)
end
nature.rock(stage, -3, 0, -0.8, 0.5)
nature.rock(stage, 2.9, 0, -1.4, 0.75)
nature.rock(stage, 3.1, 0, 1.1, 0.3)

local hero = character.new(stage)
hero.g:pos(-0.3, 0, 0)
hero.ar:pos(0.676, 1.85, -0.15):rot(-0.45, 0, 3.67)
hero.head:rot(0, 0, 0.27)
hero.al:rot(-1.4, 0, 0)

local ghost = wb.group(stage, -1.5, 3.2, 1.3):size(0.85)
for axis = 1, 3 do
  for _, a in ipairs({-0.8, 0.8}) do
    for _, b in ipairs({-0.8, 0.8}) do
      for i = -2, 2 do
        local p, s = { a, b }, { 0.08, 0.08, 0.08 }
        table.insert(p, axis, i * 0.34)
        s[axis] = 0.2
        wb.box(ghost, s[1], s[2], s[3], "#ffffff", p[1], p[2], p[3])
      end
    end
  end
end
wb.box(stage, 1.1, 1.1, 1.1, "#ff5a4d", 2, 0.55, 0.6):rot(0, 0.5, 0)

wb.hud.text("title", { text = "404", x = 0.07, y = 0.34, anchor = "left", size = 140, color = "#17233b" })
wb.hud.text("lead", { text = "This part hasn’t been placed yet.", x = 0.07, y = 0.50, anchor = "left", size = 26, color = "#17233b", w = 380 })
wb.hud.text("sub", { text = "Our builder is still holding the spot for it.", x = 0.07, y = 0.57, anchor = "left", size = 17, color = "#17233b", w = 360 })
wb.hud.button("home", { text = "Back to WeildBuild", x = 0.07, y = 0.66, anchor = "left", bg = "#ffbf1f", color = "#17233b" })
wb.on("click:home", function() print("home pressed") end)

wb.onUpdate(function()
  local i = wb.input
  local tall = i.w / i.h < 0.9
  if tall then
    wb.camera(0, 4, 21, 0, 1.5, 0, 45, 0, -0.16)
    wb.hud.set("title", "y", 0.10) wb.hud.set("lead", "y", 0.20) wb.hud.set("sub", "y", 0.27) wb.hud.set("home", "y", 0.35)
  else
    wb.camera(0, 4, 14, 0, 1.5, 0, 45, -0.2, 0)
  end
end)
