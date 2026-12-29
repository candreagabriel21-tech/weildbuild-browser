-- the sign-in panorama. The sign-in card itself is NOT here: password fields
-- belong to the platform, never to a script.
use("world")
local character, fx = use("character"), use("fx")
local R = wb.random
local SCALE = 1.4

local army, flying = {}, {}
for i = 0, 19 do
  local red = i % 2 == 1
  local f = character.new(nil, red and "#a81010" or "#1259b8", red and "#2b2f3a" or "#0a6fd0", ({1,13,20,3,8,11,9})[i % 7 + 1])
  character.sword(f.al)
  local n = i // 2
  local a, r = n * 0.628, n % 2 == 1 and 21 or 13.5
  f.cx, f.cz, f.i = math.sin(a) * r, math.cos(a) * r, i
  f.px, f.pz, f.vx, f.vz, f.yaw = f.cx + R(-5, 5), f.cz + R(-5, 5), 0, 0, 0
  f.down, f.drop, f.state, f.time, f.ph = 0, 0, "run", R(0, 2), R(0, 7)
  f.arm, f.swing, f.leg, f.gx, f.gz = 0, 0, 0, 0, 0
  f.g:pos(f.px, 0, f.pz)
  army[i + 1] = f
end

local function set(f, state, time) f.state, f.time, f.hit = state, time, false end

local function smash(f, fromX, fromZ)
  if f.down > 0 or f.drop > 0 then return end
  f.down = R(2.5, 4)
  local cos, sin = math.cos(f.yaw), math.sin(f.yaw)
  for _, p in ipairs(f.parts) do
    local x = f.px + SCALE * (p.x * cos + p.z * sin)
    local y = SCALE * p.y
    local z = f.pz + SCALE * (p.z * cos - p.x * sin)
    local dx, dz = x - fromX, z - fromZ
    local d = math.max(0.1, math.sqrt(dx * dx + dz * dz))
    local power = R(3, 8)
    p.n:setParent(nil):pos(x, y, z):rot(0, f.yaw, 0)
    if p.s then p.n:size(p.s[1] * SCALE, p.s[2] * SCALE, p.s[3] * SCALE) else p.n:size(SCALE) end
    flying[#flying + 1] = { f = f, n = p.n, x = x, y = y, z = z, rx = 0, ry = f.yaw, rz = 0,
      vx = dx / d * power, vy = R(5, 11), vz = dz / d * power, sx = R(-8, 8), sy = R(-8, 8), sz = R(-8, 8) }
  end
end

local function rebuild(f)
  for i = #flying, 1, -1 do if flying[i].f == f then table.remove(flying, i) end end
  for _, p in ipairs(f.parts) do
    p.n:setParent(f.g):pos(p.x, p.y, p.z):rot(0, 0, 0)
    if p.s then p.n:size(p.s[1], p.s[2], p.s[3]) else p.n:size(1) end
  end
  f.drop, f.state, f.time, f.vx, f.vz = 1, "run", 2, 0, 0
  f.px, f.pz = f.cx + R(-4, 4), f.cz + R(-4, 4)
end

local function act(f, dt, t)
  local e = army[(f.i % 2 == 0 and f.i + 1 or f.i - 1) + 1]
  local dx, dz = e.px - f.px, e.pz - f.pz
  local dist = math.sqrt(dx * dx + dz * dz)
  if dist == 0 then dist = 1 end
  dx, dz = dx / dist, dz / dist
  f.time = f.time - dt
  local wx, wz, face, arm = 0, 0, math.atan(dx, dz), -0.7
  local s = f.state
  if s == "run" then
    wx, wz = dx * 5, dz * 5
    if dist < 3.5 or e.down > 0 then set(f, "circle", R(1, 3)) end
  elseif s == "circle" then
    local side = f.i % 4 < 2 and 2.2 or -2.2
    local pull = (dist - 3.2) * 1.5
    wx, wz, arm = dz * side + dx * pull, -dx * side + dz * pull, -1
  elseif s == "lunge" then
    local k = 1 - f.time / 0.9
    arm = k < 0.35 and -2.9 or (k < 0.6 and -0.4 or -0.9)
    if k > 0.35 and k < 0.6 and dist > 1.4 then wx, wz = dx * 9, dz * 9 end
    if k > 0.5 and not f.hit and dist < 2.4 and e.down <= 0 then
      f.hit = true
      if math.random() < 0.18 then smash(e, f.px, f.pz) else e.vx, e.vz = e.vx + dx * 7, e.vz + dz * 7 end
    end
  elseif s == "rest" then
    arm, face = -0.15, face + math.sin(t * 2 + f.ph) * 0.5
  else
    local gx, gz = f.gx - f.px, f.gz - f.pz
    local d = math.sqrt(gx * gx + gz * gz)
    if d < 1 then set(f, "rest", R(0.6, 1.8)) else wx, wz, face = gx / d * 4.5, gz / d * 4.5, math.atan(gx, gz) end
  end
  if f.time <= 0 then
    local q = math.random()
    if f.state == "circle" and e.down <= 0 and q < 0.6 then set(f, "lunge", 0.9)
    elseif q < 0.3 then set(f, "rest", R(0.6, 1.8))
    elseif q < 0.6 then f.gx, f.gz = f.cx + R(-6, 6), f.cz + R(-6, 6) set(f, "roam", 3)
    else set(f, "run", R(1.5, 3)) end
  end
  local hx, hz = f.cx - f.px, f.cz - f.pz
  local far = math.sqrt(hx * hx + hz * hz)
  if far > 9 then wx, wz = hx / far * 5, hz / far * 5 end

  local mix = 1 - math.exp(-dt * 6)
  f.vx, f.vz = f.vx + (wx - f.vx) * mix, f.vz + (wz - f.vz) * mix
  f.px, f.pz = f.px + f.vx * dt, f.pz + f.vz * dt
  local speed = math.sqrt(f.vx * f.vx + f.vz * f.vz)
  local m, k = math.min(speed / 3, 1), 1 - math.exp(-dt * 14)
  f.ph = f.ph + speed * dt * 2.3
  local w = math.sin(f.ph)
  f.yaw = f.yaw + math.atan(math.sin(face - f.yaw), math.cos(face - f.yaw)) * (1 - math.exp(-dt * 9))
  f.arm = f.arm + (arm - f.arm) * k
  f.swing = f.swing + (w * 0.8 * m - f.swing) * k
  f.leg = f.leg + (w * 0.85 * m - f.leg) * k
  f.g:pos(f.px, math.abs(math.cos(f.ph)) * 0.14 * m, f.pz):rot(m * 0.09 + (f.state == "lunge" and 0.12 or 0), f.yaw, 0)
  f.al:rot(f.arm, 0, 0) f.ar:rot(f.swing, 0, 0) f.ll:rot(f.leg, 0, 0) f.lr:rot(-f.leg, 0, 0)
  f.head:rot(0, f.state == "rest" and math.sin(t * 1.7 + f.ph) * 0.7 or 0, 0)
end

local flash, glow = wb.light(0, 0, 0), 0
host.op("light", flash.id, 0)

local function boom(x, y, z)
  flash:pos(x, y + 2, z)
  glow = 4
  for i = 0, 13 do fx.puff(x, y, z, ({"#ffe27a", "#ff9a1f", "#ff5a1f"})[i % 3 + 1], R(2, 4), R(0.35, 0.7), 6, true) end
  for i = 0, 9 do fx.puff(x, y, z, "#6d6a70", R(2, 4.5), R(1.4, 2.6), 3, false) end
  for _, f in ipairs(army) do
    local dx, dz = f.px - x, f.pz - z
    if dx * dx + dz * dz < 20 then smash(f, x, z) end
  end
end

local balls = {}
for i = 1, 6 do
  balls[i] = { n = wb.mesh(nil, wb.geo("sphere", {0.55, 16, 12}), wb.mat("#22252c")), on = false }
  balls[i].n:show(false)
end
local wait, shot = 0.5, 0

wb.onUpdate(function(dt, t)
  local tall = wb.input.w / wb.input.h < 0.9
  local a = t * 0.06
  wb.camera(0, 8.5, 0, math.sin(a) * 18, 5.5, math.cos(a) * 18, tall and 75 or 60)
  if dt == 0 then return end
  wait = wait - dt
  if wait < 0 then
    wait = R(0.6, 1.3)
    local b = balls[shot % 6 + 1]
    shot = shot + 1
    local ang = (shot % 4) * math.pi / 2 + 0.3
    local f = army[(shot * 7) % 20 + 1]
    b.fx, b.fz, b.tx, b.tz, b.k, b.on = math.sin(ang) * 32, math.cos(ang) * 32, f.cx + R(-2, 2), f.cz + R(-2, 2), 0, true
    b.n:show(true)
  end
  for _, b in ipairs(balls) do
    if b.on then
      b.k = b.k + dt / 1.6
      local x = b.fx + (b.tx - b.fx) * b.k
      local y = 9 + (0.5 - 9) * b.k + math.sin(math.pi * math.min(b.k, 1)) * 10
      local z = b.fz + (b.tz - b.fz) * b.k
      b.n:pos(x, y, z)
      if math.random() < 0.5 then fx.puff(x, y, z, "#c9c6cc", 0.9, 0.6, 0.3, false) end
      if b.k >= 1 then b.on = false b.n:show(false) boom(b.tx, 0.5, b.tz) end
    end
  end
  for _, f in ipairs(army) do
    if f.down > 0 then
      f.down = f.down - dt
      if f.down <= 0 then rebuild(f) end
    elseif f.drop > 0 then
      f.drop = math.max(0, f.drop - dt * 1.4)
      f.g:pos(f.px, f.drop * f.drop * 9, f.pz):rot(0, f.yaw, 0)
    else
      act(f, dt, t)
    end
  end
  for _, o in ipairs(flying) do
    o.vy = o.vy - 16 * dt
    o.x, o.y, o.z = o.x + o.vx * dt, o.y + o.vy * dt, o.z + o.vz * dt
    o.rx, o.ry, o.rz = o.rx + o.sx * dt, o.ry + o.sy * dt, o.rz + o.sz * dt
    if o.y < 0.45 then
      o.y, o.vy, o.vx, o.vz = 0.45, -o.vy * 0.4, o.vx * 0.8, o.vz * 0.8
      o.sx, o.sy, o.sz = o.sx * 0.75, o.sy * 0.75, o.sz * 0.75
    end
    o.n:pos(o.x, o.y, o.z):rot(o.rx, o.ry, o.rz)
  end
  glow = glow * math.exp(-dt * 9)
  host.op("light", flash.id, glow)
end)
