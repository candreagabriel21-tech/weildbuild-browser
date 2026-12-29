-- The WeildBuild avatar (same proportions as AvatarComponents.tsx).
local M = {}
local SKIN = "#f0f56a"

function M.new(parent, shirt, pants, face)
  shirt, pants = shirt or "#a81010", pants or "#0a6fd0"
  local g = wb.group(parent):size(1.4)
  local torso = wb.box(g, 0.875, 1, 0.6, shirt, 0, 1.375, 0)
  local head = wb.group(g, 0, 2.24, 0)
  wb.box(head, 0.625, 0.625, 0.6, SKIN)
  wb.mesh(head, wb.geo("plane", {0.59, 0.59}), wb.mat("#ffffff", { asset = "face_" .. (face or 1), rough = 0.5 }), 0, 0, 0.302)
  local function limb(x, y, color, h)
    local j = wb.group(g, x, y, 0)
    wb.box(j, 0.4375, h, 0.5, color, 0, -h / 2, 0)
    return j
  end
  local c = { g = g, torso = torso, head = head,
    al = limb(-0.676, 1.85, SKIN, 0.975), ar = limb(0.676, 1.85, SKIN, 0.975),
    ll = limb(-0.244, 0.875, pants, 0.875), lr = limb(0.244, 0.875, pants, 0.875) }
  -- parts with their home offset and size, for breaking apart and rebuilding
  c.parts = {
    { n = torso, x = 0, y = 1.375, z = 0, s = { 0.875, 1, 0.6 } },
    { n = head, x = 0, y = 2.24, z = 0 },
    { n = c.al, x = -0.676, y = 1.85, z = 0 }, { n = c.ar, x = 0.676, y = 1.85, z = 0 },
    { n = c.ll, x = -0.244, y = 0.875, z = 0 }, { n = c.lr, x = 0.244, y = 0.875, z = 0 },
  }
  return c
end

function M.sword(hand)
  local s = wb.group(hand, 0, -0.9, 0.05)
  local blade = wb.geo("extrude", {0.02, 0.025, -0.09,0.2, 0.09,0.2, 0.08,1.45, 0,1.75, -0.08,1.45})
  wb.mesh(s, blade, wb.mat("#e6edf5", { metal = 0.55, rough = 0.22 })):rot(math.pi / 2, 0, 0)
  wb.box(s, 0.035, 0.07, 1.1, "#9aa6b8", 0, 0, 0.8)
  wb.box(s, 0.55, 0.13, 0.11, "#c9982f", 0, 0, 0.17)
  wb.box(s, 0.1, 0.1, 0.34, "#4a2d1b", 0, 0, -0.04)
  wb.box(s, 0.17, 0.17, 0.14, "#c9982f", 0, 0, -0.27)
end

function M.hammer(parent)
  local h = wb.group(parent)
  wb.box(h, 0.18, 1.4, 0.18, "#9a6234", 0, 0.2, 0)
  wb.box(h, 0.9, 0.45, 0.45, "#8c98a8", 0, 1, 0)
  return h
end
return M
