-- wb: the WeLua 2 standard library. Plain Lua on top of five host functions,
-- so new features are new Lua modules - the engine does not change.
local op = host.op
local wb = { time = 0, input = INPUT }
local count = 0
local function nid(p) count = count + 1 return p .. count end

function wb.random(a, b) return a + math.random() * (b - a) end
function wb.pick(t) return t[math.random(#t)] end
function wb.clamp(v, a, b) return math.max(a, math.min(b, v)) end
function wb.length(x, y, z) return math.sqrt(x*x + y*y + z*z) end

-- geometry and materials are cached: identical requests share one object
local geos, mats = {}, {}
function wb.geo(kind, args, jitter, uv)
  local key = kind .. ":" .. table.concat(args, ",") .. ":" .. (jitter or 0) .. ":" .. (uv or 0)
  if not geos[key] then
    geos[key] = nid("g")
    op("geo", geos[key], kind, args, jitter or 0, uv or 0)
  end
  return geos[key]
end

function wb.mat(color, o)
  o = o or {}
  local key = color .. "|" .. tostring(o.rough) .. "|" .. tostring(o.metal) .. "|" .. tostring(o.flat) .. "|" .. tostring(o.tex) .. "|" .. tostring(o.asset) .. "|" .. tostring(o.opacity) .. "|" .. tostring(o.emissive) .. "|" .. tostring(o.fog)
  if not mats[key] then
    mats[key] = nid("m")
    local p = { color = color }
    for k, v in pairs(o) do p[k] = v end
    op("mat", mats[key], p)
  end
  return mats[key]
end

function wb.texture(size, repeats, cmds)
  local id = nid("t")
  op("tex", id, size, repeats, cmds)
  return id
end

-- nodes remember their own transform, so scripts can read what they set
local Node = {}
Node.__index = Node
function Node:pos(x, y, z) self.x, self.y, self.z = x, y, z op("p", self.id, x, y, z) return self end
function Node:rot(x, y, z) self.rx, self.ry, self.rz = x, y, z op("r", self.id, x, y, z) return self end
function Node:size(x, y, z) op("s", self.id, x, y or x, z or x) return self end
function Node:show(v) if self.visible ~= v then self.visible = v op("vis", self.id, v) end return self end
function Node:setParent(p) op("parent", self.id, p and p.id or "") return self end
function Node:remove() op("del", self.id) end

local function node(kind, parent, geo, mat, x, y, z)
  local n = setmetatable({ id = nid("n"), x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, visible = true }, Node)
  op("node", n.id, kind, parent and parent.id or "", geo or "", mat or "")
  if x then n:pos(x, y, z) end
  return n
end

function wb.group(parent, x, y, z) return node("group", parent, nil, nil, x, y, z) end
function wb.mesh(parent, geo, mat, x, y, z) return node("mesh", parent, geo, mat, x, y, z) end
function wb.sprite(tex) return node("sprite", nil, nil, tex) end
function wb.light(x, y, z) return node("point", nil, nil, nil, x, y, z) end

function wb.box(parent, w, h, d, color, x, y, z)
  local m = wb.mesh(parent, wb.geo("box", {1, 1, 1}), wb.mat(color), x or 0, y or 0, z or 0)
  return m:size(w, h, d)
end

function wb.camera(px, py, pz, tx, ty, tz, fov, shiftX, shiftY)
  op("cam", px, py, pz, tx, ty, tz, fov, shiftX or 0, shiftY or 0)
end
function wb.env(o) op("env", o) end

wb.hud = {
  text = function(id, o) op("hud", id, "text", o) end,
  button = function(id, o) op("hud", id, "button", o) end,
  bar = function(id, o) op("hud", id, "bar", o) end,
  panel = function(id, o) op("hud", id, "panel", o) end,
  image = function(id, o) op("hud", id, "image", o) end,
  set = function(id, key, value) op("hudset", id, key, value) end,
  clear = function() op("hudclear") end,
}

-- events and tasks
local updates, handlers = {}, {}
function wb.onUpdate(fn) updates[#updates + 1] = fn end
function wb.on(name, fn) handlers[name] = fn end       -- wb.on("click:play", fn)
function wb.start(fn, ...) host.spawn(fn, ...) end     -- its own task; may wait
function wb.wait(s) host.wait(s) end
function wb.every(seconds, fn)
  host.spawn(function() while true do host.wait(math.max(seconds, 0.03)) fn() end end)
end
function wb.after(seconds, fn) host.spawn(function() host.wait(seconds) fn() end) end

function __frame(dt, input, events)
  wb.input = input
  if not input.still then wb.time = wb.time + dt end
  for _, e in ipairs(events) do
    local fn = handlers[e.type .. ":" .. e.id]
    if fn then host.spawn(fn) end
  end
  for _, fn in ipairs(updates) do host.spawn(fn, input.still and 0 or dt, wb.time) end
end

function print(...)
  local out = {}
  for i = 1, select("#", ...) do out[#out + 1] = tostring((select(i, ...))) end
  host.log(table.concat(out, " "))
end

return wb
