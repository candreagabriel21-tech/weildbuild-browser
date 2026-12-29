local M = {}
local R = wb.random
local function low(color) return wb.mat(color, { rough = 0.95, flat = true }) end
function M.cyl(top, bottom, h, sides, jitter) return wb.geo("cyl", {top, bottom, h, sides or 18, 3}, jitter) end

function M.rock(p, x, y, z, r)
  wb.mesh(p, wb.geo("dodeca", {1}, 0.15), low("#878d93"), x, y + r * 0.4, z):size(r * 1.2, r * 0.7, r):rot(0, R(0, 6), 0)
  wb.mesh(p, wb.geo("dodeca", {1}, 0.2), low("#5d8a3a"), x, y + r * 0.75, z):size(r * 0.86, r * 0.3, r * 0.71)
end

function M.weed(p, x, y, z)
  local cone = wb.geo("cyl", {0, 0.05, 1, 4, 1})
  for i = 1, 6 do
    local h = R(0.25, 0.6)
    wb.mesh(p, cone, low(i % 2 == 0 and "#3f9a3a" or "#6fbf45"), x + R(-0.2, 0.2), y + h / 2, z + R(-0.2, 0.2)):size(1, h, 1):rot(0, 0, R(-0.4, 0.4))
  end
end

local LEAF = { "#2f8f3a", "#4aa83f", "#7cb342", "#d98b2b", "#b8452f", "#1f6b45" }
function M.tree(p, x, z, kind, scale)
  local g = wb.group(p, x, 0, z):size(scale)
  local leaf, ico = wb.pick(LEAF), wb.geo("icosa", {1}, 0.14)
  wb.mesh(g, M.cyl(0.25, 0.45, 3, 7), low(kind == 3 and "#e8e4d8" or "#6e4326"), 0, 1.5, 0)
  if kind == 0 then
    for j = 0, 3 do wb.mesh(g, M.cyl(0.05, 2 - j * 0.4, 1.7, 9, 0.12), low("#24694a"), 0, 2.6 + j * 1.05, 0) end
  elseif kind == 3 then
    wb.mesh(g, ico, low("#a5c94a"), 0, 4.4, 0):size(1.2, 2.3, 1.2)
  else
    for _, c in ipairs({ {0,4,0,2}, {1.3,3.4,0.4,1.3}, {-1.2,3.6,-0.3,1.4}, {0.2,5.3,0,1.3} }) do
      wb.mesh(g, ico, low(leaf), c[1], c[2], c[3]):size(c[4], c[4] * (kind == 2 and 1.3 or 0.85), c[4])
    end
  end
  return g
end
return M
