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

function run(expected: string[] | string, pending: string[] | string): number {
  const j = (v: string[] | string) => (Array.isArray(v) ? v.join("\n") : v);
  const script = `set -Eeuo pipefail\n${extractFunction()}\nmigration_sets_match "$1" "$2"`;
  try {
    execFileSync("bash", ["-c", script, "bash", j(expected), j(pending)], {
      stdio: "pipe",
    });
    return 0;
  } catch (e) {
    return (e as { status: number }).status;
  }
}

describe("migration_sets_match", () => {
  it("empty expected + zero pending is ok", () => expect(run([], [])).toBe(0));
  it("empty expected + one pending fails", () => expect(run([], [A])).toBe(1));
  it("expected {A} + pending {A} is ok", () => expect(run([A], [A])).toBe(0));
  it("expected {A} + pending {A,B} fails", () =>
    expect(run([A], [A, B])).toBe(1));
  it("expected {A,B} + pending {B,A} is ok", () =>
    expect(run([A, B], [B, A])).toBe(0));
  it("expected {A,B} + pending {A} fails", () =>
    expect(run([A, B], [A])).toBe(1));
  it("malformed name fails", () => {
    expect(run(["Migration123"], ["Migration123"])).toBe(1);
    expect(run([A], [`${A}.ts`])).toBe(1);
  });
  it("duplicates on both sides fail", () =>
    expect(run([A, A], [A, A])).toBe(1));
  it("blank lines and trailing newline are ignored", () => {
    expect(run(`${A}\n\n${B}\n`, `\n${B}\n${A}\n\n`)).toBe(0);
    expect(run("", "\n")).toBe(0);
  });
  it("trailing space or CR fails", () => {
    expect(run([A], [`${A} `])).toBe(1);
    expect(run([A], [`${A}\r`])).toBe(1);
  });
  it("glob-like name fails", () =>
    expect(run(["Migration2026121420000?"], ["Migration2026121420000?"])).toBe(
      1,
    ));
});
