"""Verify Lua ground truth via the installed liblua5.4 shared library."""
import ctypes

lua = ctypes.CDLL("liblua5.4.so.0")

lua.luaL_newstate.restype = ctypes.c_void_p
lua.luaL_openlibs.argtypes = [ctypes.c_void_p]
lua.luaL_loadstring.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
lua.luaL_loadstring.restype = ctypes.c_int
lua.lua_pcallk.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p]
lua.lua_pcallk.restype = ctypes.c_int
lua.lua_tolstring.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_size_t)]
lua.lua_tolstring.restype = ctypes.c_char_p

L = lua.luaL_newstate()
lua.luaL_openlibs(L)

def run(code: str) -> str:
    rc = lua.luaL_loadstring(L, code.encode())
    if rc == 0:
        rc = lua.lua_pcallk(L, 0, 1, 0, None, None)
    if rc != 0:
        err = lua.lua_tolstring(L, -1, None)
        return f"ERROR: {err.decode() if err else rc}"
    out = lua.lua_tolstring(L, -1, None)
    return out.decode() if out else "(nil)"

tests = [
    # gsub with empty-matching pattern
    'return string.gsub("hello", "l*", "L")',
    'return string.gsub("aa bb cc", "(%a)%1", "%1")',
    'return (string.gsub("hello world", "o", "0"))',
    'return string.gsub("abc", "x*", "-")',
    'return string.gsub("", "x*", "-")',
    # find with captures
    'local s,e = string.find("k=v,x=y", "(%w+)=(%w+)") return s..","..e',
    # sub default
    'return string.sub("hello", -3)',
    # format
    'return string.format("%d %s %.2f", 42, "hi", 3.14159)',
    'return string.format("[%5s]", "ab")',
    # gmatch
    'local n=0 for w in string.gmatch("the quick brown fox", "%a+") do n=n+1 end return n',
    # misc
    'return ("abc"):upper()',
    'return 10 // 3, -7 % 3, 2^3^2',
    'return tostring(1/0), 0.1 + 0.2',
    'return select("#", 1, 2, nil)',
    'return table.concat({3,1,2}, ",")',
    'local t={} t[1]=1 t[2]=2 t[4]=4 return #t',
    'return string.match("[xy]z", "%[%a+%]")',
    'return string.match("x the", "%sthe")',
    'return (string.gsub("hello", "l*", "L"))',
    'return string.format("%05d", 42)',
    'local ok, err = pcall(function() error("boom") end) return ok, err',
    'return math.fmod(-7, 3), -7 % 3',
]
for t in tests:
    print(f"{t}\n  => {run(t)}")
