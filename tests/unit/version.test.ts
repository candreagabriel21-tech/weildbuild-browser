// WeildBuild browser, unit tests: version comparison for the server's version gate.
// Run: npm test

import assert from "node:assert/strict";
import test from "node:test";
import { versionBelow } from "../../src/platform/version";

test("versions compare numerically, prereleases sort before the release", () => {
  assert.equal(versionBelow("1.0.0", "1.0.0"), false);
  assert.equal(versionBelow("1.0.0", "1.0.1"), true);
  assert.equal(versionBelow("1.2.0", "1.10.0"), true, "numeric, not lexical");
  assert.equal(versionBelow("1.10.0", "1.2.0"), false);
  assert.equal(versionBelow("1.0.0-alpha", "1.0.0"), true, "alpha is older than the release");
  assert.equal(versionBelow("1.0.0", "1.0.0-alpha"), false);
  assert.equal(versionBelow("1.0.0-beta", "1.0.0-alpha"), false, "beta is newer than alpha");
  assert.equal(versionBelow("1.0.0-alpha", "1.0.0-beta"), true);
  assert.equal(versionBelow("1.0", "1.0.0"), false, "missing parts are zero");
  assert.equal(versionBelow("v1.0.0", "1.0.0"), false, "a leading v is ignored");
  assert.equal(versionBelow("1.0.0-alpha", "1.0.0"), true);
  assert.equal(versionBelow("0.9.9", "1.0.0-alpha"), true);
});
