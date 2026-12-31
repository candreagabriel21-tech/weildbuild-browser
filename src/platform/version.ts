// WeildBuild client, version comparison.
// Used by the shell to decide whether this client is older than the server requires.

/** True when version `a` is older than `b` ("1.2.0" > "1.0.0-alpha" > "1.0.0"). Prereleases sort before the release. */
export function versionBelow(a: string, b: string): boolean {
  const parse = (v: string) => {
    const [core, pre] = v.trim().replace(/^v/, "").split("-", 2) as [string, string | undefined];
    const nums = core.split(".").map((n) => Number.parseInt(n, 10) || 0);
    while (nums.length < 3) nums.push(0);
    return { nums, pre: pre ?? "" };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i];
  }
  if (x.pre === y.pre) return false;
  if (!x.pre) return false;
  if (!y.pre) return true;
  return x.pre < y.pre;
}
