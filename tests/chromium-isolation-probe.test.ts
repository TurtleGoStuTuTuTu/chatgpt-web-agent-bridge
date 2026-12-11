import { describe, expect, it } from "bun:test";
import { checkOuterBoundary, namespaceFailure, reportIsSandboxed } from "../deploy/chromium-isolation-probe";

const status = "CapPrm:\t0000\nCapEff:\t0000\nCapBnd:\t0000\nNoNewPrivs:\t1\nSeccomp:\t2\n";
const rows = [["Layer 1 Sandbox", "Namespace"], ["PID namespaces", "Yes"], ["Network namespaces", "Yes"], ["Seccomp-BPF sandbox", "Yes"]];
describe("offline Chromium isolation probe", () => {
  it("requires measured non-root, capabilities, no-new-privileges, seccomp and no external interface", () => {
    expect(checkOuterBoundary(status, 1000, false)).toBe(true);
    for (const field of ["CapPrm", "CapEff", "CapBnd", "NoNewPrivs", "Seccomp"]) {
      expect(checkOuterBoundary(status.replace(field, "missing"), 1000, false)).toBe(false);
    }
    expect(checkOuterBoundary(status.replace("CapBnd:\t0000", "CapBnd:\t0020"), 1000, false)).toBe(false);
    expect(checkOuterBoundary(status, 0, false)).toBe(false);
    expect(checkOuterBoundary(status, 1000, true)).toBe(false);
  });
  it("never treats Docker's outer seccomp alone as Chromium's sandbox", () => {
    expect(reportIsSandboxed(rows)).toBe(true);
    for (const row of rows) expect(reportIsSandboxed(rows.filter(r => r !== row))).toBe(false);
    expect(reportIsSandboxed([["Layer 1 Sandbox", "SUID"], ...rows.slice(1)])).toBe(false);
    expect(reportIsSandboxed([["Namespace Sandbox", "Yes"], ...rows.slice(1)])).toBe(true);
  });
  it("keeps unknown launch errors separate from sandbox unavailability", () => {
    expect(namespaceFailure("FATAL: No usable sandbox!")).toBe(true);
    expect(namespaceFailure("Failed to move to new namespace: pid namespaces, errno = Operation not permitted")).toBe(true);
    expect(namespaceFailure("browser was closed; try disabling sandbox")).toBe(false);
    expect(namespaceFailure("ENOENT: chromium")).toBe(false);
  });
});
