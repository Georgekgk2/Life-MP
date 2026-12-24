import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../infra/scripts/promote-public-demo.sh",
);

function extractFunction(name: string): string {
  const source = readFileSync(SCRIPT, "utf8");
  const match = source.match(
    new RegExp(`# BEGIN PURE ${name}\\n([\\s\\S]*?)# END PURE ${name}`),
  );
  if (!match) throw new Error(`pure function markers missing for ${name}`);
  return match[1];
}

function runShell(body: string): { status: number; output: string } {
  try {
    const output = execFileSync("bash", ["-c", body], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, output };
  } catch (error) {
    const result = error as {
      status: number;
      stdout?: Buffer;
      stderr?: Buffer;
    };
    return {
      status: result.status,
      output: `${result.stdout?.toString() ?? ""}${result.stderr?.toString() ?? ""}`,
    };
  }
}

const finish = extractFunction("finish");
const startApps = extractFunction("start_apps");
const stopAfterCutover = extractFunction("stop_irreversible_cutover_apps");
const indexValidity = extractFunction("privacy_retention_index_valid");

function finishHarness(
  migrationStarted: number,
  cutoverStarted: number,
  composeStub: string,
  stoppedStub: string,
) {
  const testableFinish = finish.replace(
    '[[ -e "$STATE/MIGRATION_STARTED" && -e "$STATE/CUTOVER_STARTED" ]]',
    "(( MIGRATION_STARTED == 1 && CUTOVER_STARTED == 1 ))",
  );
  return `set +e
STATE=/unused/test/state
DIR=/test/deploy
MUTATED=1
MIGRATION_STARTED=${migrationStarted}
CUTOVER_STARTED=${cutoverStarted}
compose() { ${composeStub}; }
apps_stopped() { ${stoppedStub}; }
rollback_apps() { echo rollback-attempted; return 0; }
${stopAfterCutover}
${testableFinish}
`;
}

describe("promote-public-demo cutover failure handling", () => {
  it("requires the exact archived-only index key and AND predicate", () => {
    const result = runShell(
      `set -e
psql_scalar() { cat; }
${indexValidity}
privacy_retention_index_valid`,
    );
    expect(result.status).toBe(0);
    expect(result.output).toContain("i.indnkeyatts=1 AND i.indnatts=1");
    expect(result.output).toContain(
      "pg_get_indexdef(i.indexrelid,1,true)='archived_at'",
    );
    expect(result.output).toContain(
      "pg_get_expr(i.indpred,i.indrelid)='((status = ''archived''::text) AND (deleted_at IS NULL))'",
    );
    expect(result.output).not.toContain(" LIKE ");
  });

  it("keeps both application services stopped after the second startup fails", () => {
    const result = runShell(
      `${finishHarness(
        1,
        1,
        `echo "compose $*"; [[ "$*" != *"up -d --no-deps --no-build --pull never --wait --wait-timeout 180 storefront"* ]]`,
        `return 0`,
      )}
${startApps}
start_apps
finish`,
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain("both application services were stopped");
    expect(result.output).toContain(
      "compose /test/deploy/docker-compose.prod.yml stop --timeout 30 storefront commerce",
    );
  });

  it("stops both services after health failure and preserves the original failure", () => {
    const result = runShell(
      `${finishHarness(
        1,
        1,
        `echo "compose $*"; return 0`,
        `echo verified; return 0`,
      )}
health() { return 1; }
health
finish`,
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain("both application services were stopped");
    expect(result.output).toContain("verified");
  });

  it("reports failed stop verification without claiming the apps are stopped", () => {
    const result = runShell(
      `${finishHarness(1, 1, `return 0`, `return 1`)}
false
finish`,
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain("application stop verification failed");
    expect(result.output).toContain("stop/verification failed");
    expect(result.output).not.toContain(
      "both application services were stopped",
    );
  });

  it("retains pre-migration automatic rollback behavior", () => {
    const result = runShell(
      `${finishHarness(0, 0, `return 0`, `return 0`)}
false
finish`,
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain("rollback-attempted");
    expect(result.output).toContain("captured prior images restored");
  });
});

describe("release migration command", () => {
  it("never asks Medusa to revert other modules when a migration fails", () => {
    const commands = readFileSync(SCRIPT, "utf8")
      .split("\n")
      .filter((line) => line.includes("db:migrate"));
    expect(commands).toHaveLength(1);
    expect(commands[0]).not.toContain("--all-or-nothing");
  });
});

describe("release schema expectations", () => {
  const section = (name: string) => {
    const script = readFileSync(SCRIPT, "utf8");
    const start = script.indexOf(`\n${name}() {`);
    return script.slice(start, script.indexOf("\n}\n", start));
  };
  const expected = (name: string, probe: string) => {
    const value = section(name).match(
      new RegExp(`\\$\\(${probe}\\)" = (\\d+)`),
    )?.[1];
    if (!value) throw new Error(`${name} has no expected value for ${probe}`);
    return Number(value);
  };

  it("starts from the schema left by the previous release", () => {
    const list = readFileSync(SCRIPT, "utf8").match(
      /^EXPECTED_MIGRATIONS=\((.*)\)$/m,
    )?.[1];
    expect(list).toBeDefined();
    const added = (list?.match(/Migration\d{14}\|/g) ?? []).length;
    expect(
      expected("migration_preflight", "migration_journal_count") + added,
    ).toBe(expected("verify_schema", "migration_journal_count"));
    if (added > 0) return;
    // Without a migration the schema before and after the release is the same.
    for (const probe of [
      "inquiry_privacy_columns",
      "application_privacy_columns",
    ])
      expect(expected("migration_preflight", probe)).toBe(
        expected("verify_schema", probe),
      );
  });
});
