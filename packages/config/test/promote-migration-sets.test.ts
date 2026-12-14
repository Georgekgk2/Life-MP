import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The remote script runs privileged top-level code, so it is never sourced. Only the block between
// the BEGIN/END PURE migration_sets_match marker comments is extracted (sed) and run in bash.
const SCRIPT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../infra/scripts/promote-public-demo.sh",
);
const A = "Migration20261214200000";
const B = "Migration20261215100000";

function extractFunction(): string {
  const text = readFileSync(SCRIPT, "utf8");
  const m = text.match(
    /# BEGIN PURE migration_sets_match[^\n]*\n([\s\S]*?)# END PURE migration_sets_match/,
  );
  if (!m) throw new Error("pure function markers missing");
  return m[1];
}

function run(expected: string[], pending: string[]): number {
  const script = `set -u\n${extractFunction()}\nmigration_sets_match "$1" "$2"`;
  try {
    execFileSync("bash", ["-c", script, "bash", expected.join("\n"), pending.join("\n")], {
      stdio: "pipe",
    });
    return 0;
  } catch (e) {
    return (e as { status: number }).status;
  }
}

describe("migration_sets_match", () => {
  it("empty expected + zero pending is ok", () => expect(run([], [])).toBe(0));
  it("empty expected + one pending fails", () => expect(run([], [A])).not.toBe(0));
  it("expected {A} + pending {A} is ok", () => expect(run([A], [A])).toBe(0));
  it("expected {A} + pending {A,B} fails", () => expect(run([A], [A, B])).not.toBe(0));
  it("expected {A,B} + pending {B,A} is ok", () => expect(run([A, B], [B, A])).toBe(0));
  it("expected {A,B} + pending {A} fails", () => expect(run([A, B], [A])).not.toBe(0));
  it("malformed name fails", () => {
    expect(run(["Migration123"], ["Migration123"])).not.toBe(0);
    expect(run([A], [`${A}.ts`])).not.toBe(0);
  });
});
