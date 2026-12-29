-- voxel clouds built from the game's cloud map (module "clouds_map")
local map, N = use("clouds_map"), 96
local P, n = {}, 0
local function on(x, z) return x >= 0 and z >= 0 and x < N and z < N and map:byte(z * N + x + 1) == 49 end
local function quad(ax,ay,az, bx,by,bz, cx,cy,cz, dx,dy,dz)
  for _, v in ipairs({ax,ay,az, bx,by,bz, cx,cy,cz, ax,ay,az, cx,cy,cz, dx,dy,dz}) do n = n + 1 P[n] = v end
end
for z = 0, N - 1 do
  for x = 0, N - 1 do
    if on(x, z) then
      local a, c, h = x * 3, z * 3, 1.5
      local b, d = a + 3, c + 3
      quad(a,h,c, a,h,d, b,h,d, b,h,c)
      quad(a,0,c, b,0,c, b,0,d, a,0,d)
      if not on(x - 1, z) then quad(a,0,c, a,0,d, a,h,d, a,h,c) end
      if not on(x + 1, z) then quad(b,0,d, b,0,c, b,h,c, b,h,d) end
      if not on(x, z - 1) then quad(b,0,c, a,0,c, a,h,c, b,h,c) end
      if not on(x, z + 1) then quad(a,0,d, b,0,d, b,h,d, a,h,d) end
    end
  end
end
local geo = "clouds"
host.op("geo", geo, "tris", P, 0, 0)
local mat = wb.mat("#ffffff", { emissive = "#8b98a8", opacity = 0.8, fog = false, rough = 1 })

return function(y, scale)
  local w = N * 3 * scale
  local g = wb.group(nil, 0, y, -w / 2)
  for k = -1, 0 do wb.mesh(g, geo, mat, k * w, 0, 0):size(scale) end
  wb.onUpdate(function(_, t) g:pos((t * 1.2) % w, y, -w / 2) end)
end
