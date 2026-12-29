-- pooled soft particles: fire, smoke, dust
local M = {}
local R = wb.random
local soft = wb.texture(64, 1, { {"radial", "#ffffffff", "#ffffffcc", "#ffffff00"} })
local puffs, nextPuff = {}, 0
for i = 1, 150 do
  local n = wb.sprite(soft)
  n.visible = false -- sprites start hidden
  puffs[i] = { n = n, on = false }
end

function M.puff(x, y, z, color, size, life, spread, glow)
  nextPuff = nextPuff % #puffs + 1
  local p = puffs[nextPuff]
  p.x, p.y, p.z = x, y, z
  p.vx, p.vy, p.vz = R(-1, 1) * spread, R(0, 1) * spread, R(-1, 1) * spread
  p.size, p.life, p.age, p.on = size, life, 0, true
  host.op("tint", p.n.id, color)
  host.op("blend", p.n.id, glow)
  p.n:size(0.1):pos(x, y, z):show(true)
end

wb.onUpdate(function(dt)
  if dt == 0 then return end
  local drag = 1 - dt * 2.2
  for _, p in ipairs(puffs) do
    if p.on then
      p.age = p.age + dt
      local k = p.age / p.life
      if k >= 1 then p.on = false p.n:show(false)
      else
        p.x, p.y, p.z = p.x + p.vx * dt, p.y + p.vy * dt, p.z + p.vz * dt
        p.vx, p.vy, p.vz = p.vx * drag, p.vy * drag + dt * 1.5, p.vz * drag
        p.n:pos(p.x, p.y, p.z):size(p.size * (0.3 + math.sqrt(k)))
        host.op("opacity", p.n.id, (1 - k) * 0.9)
      end
    end
  end
end)
return M
