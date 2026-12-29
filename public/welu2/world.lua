-- the panorama's scenery: ground, castles, trees, city and blimps
local nature, clouds = use("nature"), use("clouds")
local R = wb.random
local M = {}
wb.env({ sky = "#bfe0ff", skyTop = "#3f74c9", fogColor = "#bfe0ff", fogNear = 70, fogFar = 230,
  hemi = 0.65, sun = 0.7, sunX = 25, sunY = 40, sunZ = 15, shadow = 45, shadowRes = 2048 })

local studs = wb.texture(64, 330, { {"fill", "#4fa845"}, {"circle", 33, 34, 19, "#3e8a37"}, {"circle", 31, 31, 18, "#62bd56"} })
wb.mesh(nil, wb.geo("plane", {600, 600}), wb.mat("#ffffff", { tex = studs, rough = 0.9 })):rot(-math.pi / 2, 0, 0)

local function castle(a, c)
  local g = wb.group(nil, math.sin(a) * 34, 0, math.cos(a) * 34):rot(0, a + math.pi, 0)
  local stone = "#b9bec8"
  wb.box(g, 12, 5, 3, stone, 0, 2.5, 0)
  wb.box(g, 3, 3.4, 0.2, "#6b4324", 0, 1.7, 1.55)
  for x = -5, 5, 2 do wb.box(g, 1, 1, 3, stone, x, 5.5, 0) end
  for i = 1, 14 do wb.box(g, 1, 0.5, 0.1, "#a4a9b5", R(-5, 5), R(0.5, 4.5), 1.52) end
  for _, x in ipairs({-7, 7}) do
    wb.box(g, 4, 10, 4, "#a9afbb", x, 5, 0)
    wb.box(g, 0.6, 1.4, 0.1, "#26314d", x, 7, 2.01)
    for i = 0, 3 do wb.box(g, 4.8 - i * 1.2, 0.8, 4.8 - i * 1.2, c, x, 10.4 + i * 0.8, 0) end
    wb.box(g, 0.15, 2.5, 0.15, "#6b4324", x, 14.6, 0)
    wb.box(g, 1.6, 0.9, 0.08, c, x + 0.8, 15.3, 0)
  end
end
for i = 0, 3 do castle(i * math.pi / 2 + 0.3, i % 2 == 1 and "#c92a2a" or "#1c6dd0") end

for i = 0, 109 do
  local a, r = i * 0.0571 + R(0, 0.05), R(44, 72)
  nature.tree(nil, math.sin(a) * r, math.cos(a) * r, (i * 7) % 4, R(0.7, 1.6))
end
for i = 1, 26 do local a, r = R(0, 7), R(7, 38) nature.rock(nil, math.sin(a) * r, 0, math.cos(a) * r, R(0.3, 1)) end
for i = 1, 60 do local a, r = R(0, 7), R(6, 40) nature.weed(nil, math.sin(a) * r, 0, math.cos(a) * r) end

local windows = {}
for i, c in ipairs({"#8f9bb0", "#b9a58f", "#6f8fb5", "#a9b0b8"}) do
  local cmds = { {"fill", c} }
  for x = 0, 3 do for y = 0, 3 do
    cmds[#cmds + 1] = { "rect", x * 16 + 4, y * 16 + 3, 8, 10, math.random() < 0.2 and "#ffe9a0" or "#33476b" }
  end end
  windows[i] = wb.texture(64, 1, cmds)
end
-- window textures repeat by scaling the UVs, so each size has its own shape
for i = 0, 129 do
  local a = i * 0.0483 + R(0, 0.03)
  local r = i % 2 == 1 and R(100, 115) or R(122, 150)
  local h = math.floor(R(8, i % 2 == 1 and 22 or 42))
  local w = math.floor(R(4, 9))
  local g = wb.group(nil, math.sin(a) * r, 0, math.cos(a) * r):rot(0, a, 0)
  local mat = wb.mat("#ffffff", { tex = windows[i % 4 + 1], rough = 0.6 })
  local function tower(w2, h2, y) wb.mesh(g, wb.geo("box", {w2, h2, w2}, 0, 1), mat, 0, y + h2 / 2, 0) end
  tower(w, h, 0)
  if i % 3 == 0 then tower(w * 0.65, h * 0.35, h) wb.box(g, 0.3, 6, 0.3, "#555f70", 0, h * 1.35 + 3, 0)
  else wb.box(g, w * 0.4, 1.2, w * 0.4, "#596377", w * 0.2, h + 0.6, 0) end
end

local blimps = {}
local profile = { 24 }
for j = 0, 20 do
  local u = j / 20
  profile[#profile + 1] = math.max(0.02, 2.4 * math.abs(math.sin(math.pi * u)) ^ 0.6 * (0.65 + 0.35 * u))
  profile[#profile + 1] = u * 12 - 6
end
for i = 0, 2 do
  local orbit = wb.group()
  local g = wb.group(orbit, 0, 22, 52)
  local c = i % 2 == 1 and "#c92a2a" or "#1c6dd0"
  wb.mesh(g, wb.geo("lathe", profile), wb.mat("#e9e6dd", { rough = 0.4, metal = 0.15 })):rot(0, 0, -math.pi / 2)
  for _, x in ipairs({-1.5, 1.5}) do
    wb.mesh(g, wb.geo("torus", {x < 0 and 2.07 or 2.34, 0.14, 6, 32}), wb.mat(c), x, 0, 0):rot(0, math.pi / 2, 0)
  end
  local fin = wb.geo("extrude", {0.14, 0, 0,0, 2.6,0, 0.9,2, 0,2})
  for k = 0, 3 do
    local h = wb.group(g, -5.6, 0, 0):rot(k * math.pi / 2, 0, 0)
    wb.mesh(h, fin, wb.mat(c), 0, 0.6, 0)
  end
  wb.box(g, 3, 0.8, 1.1, "#7a4a28", 0.3, -3, 0)
  for k = 0, 3 do wb.box(g, 0.3, 0.3, 1.14, "#bfe6ff", -0.7 + k * 0.55, -2.9, 0) end
  for _, x in ipairs({-0.8, 1.4}) do for _, z in ipairs({-0.45, 0.45}) do wb.box(g, 0.07, 0.9, 0.07, "#3a3f4a", x, -2.35, z) end end
  local props = {}
  for j, z in ipairs({-0.9, 0.9}) do
    local h = wb.group(g, -1.4, -3, z)
    wb.box(h, 0.08, 1.3, 0.16, "#3a3f4a")
    wb.box(h, 0.08, 0.16, 1.3, "#3a3f4a")
    props[j] = h
  end
  blimps[i + 1] = { orbit = orbit, g = g, props = props, a = R(0, 7), c = R(0, 7), d = R(0, 7), turn = i * 2.1 + 0.5, i = i }
end

clouds(52, 1.4)

wb.onUpdate(function(dt, t)
  for _, b in ipairs(blimps) do
    b.turn = b.turn + dt * (0.025 + b.i * 0.006)
    b.orbit:rot(0, b.turn, 0)
    b.g:pos(math.sin(t * 0.23 + b.a) * 3, 22 + b.i * 1.5 + math.sin(t * 0.6 + b.c) * 1.3 + math.sin(t * 1.3 + b.a) * 0.3, 53 + math.sin(t * 0.31 + b.d) * 3)
    b.g:rot(math.sin(t * 0.7 + b.d) * 0.07, math.sin(t * 0.27 + b.c) * 0.18, math.sin(t * 0.43 + b.a) * 0.06)
    for _, p in ipairs(b.props) do p:rot(t * 18, 0, 0) end
  end
end)
return M
