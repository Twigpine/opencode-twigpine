import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "@opencode-ai/plugin";
import plugin from "../src/index.js";
import { createCli, isOlder, parseVersion } from "../src/cli.js";

let dir: string;

/**
 * Write a fake CLI. `--version` prints the given version; any other call runs
 * `behaviour`, then prints its arguments and TWIGPINE_NODE as JSON.
 */
function fakeCli(name: string, version: string, behaviour = ""): string {
  const file = join(dir, name);
  writeFileSync(
    file,
    `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("twigpine ${version}"); process.exit(0); }
${behaviour}
console.log(JSON.stringify({ args, node: process.env.TWIGPINE_NODE }));
`
  );
  chmodSync(file, 0o755);
  return file;
}

type Asked = { permission: string; patterns: string[] };

function ctx(signal?: AbortSignal, asked: Asked[] = []): ToolContext {
  return {
    sessionID: "s",
    messageID: "m",
    agent: "test",
    directory: dir,
    worktree: dir,
    abort: signal ?? new AbortController().signal,
    metadata() {},
    async ask(input: Asked) {
      asked.push({ permission: input.permission, patterns: input.patterns });
    },
  } as ToolContext;
}

async function load(options: Record<string, unknown>) {
  return plugin.server({} as never, options);
}

async function call(
  options: Record<string, unknown>,
  name: string,
  args: Record<string, unknown> = {}
) {
  const hooks = await load(options);
  const out = await hooks.tool![name].execute(args as never, ctx());
  return JSON.parse(out as string) as { args: string[]; node: string };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "opencode-twigpine-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("plugin", () => {
  test("registers only twigpine_* tools", async () => {
    const hooks = await load({});
    const names = Object.keys(hooks.tool!);
    expect(names.length).toBe(11);
    for (const name of names) expect(name).toStartWith("twigpine_");
  });

  test("has the expected id", () => {
    expect(plugin.id).toBe("opencode-twigpine");
  });

  test("shell.env sets TWIGPINE_NODE from the option", async () => {
    const hooks = await load({ nodeUrl: "http://localhost:7545" });
    const output = { env: {} as Record<string, string> };
    await hooks["shell.env"]!({ cwd: dir }, output);
    expect(output.env).toEqual({ TWIGPINE_NODE: "http://localhost:7545" });
  });

  test("node defaults to the public node", async () => {
    const saved = process.env.TWIGPINE_NODE;
    delete process.env.TWIGPINE_NODE;
    try {
      const hooks = await load({});
      const output = { env: {} as Record<string, string> };
      await hooks["shell.env"]!({ cwd: dir }, output);
      expect(output.env.TWIGPINE_NODE).toBe("https://node.twigpine.com");
    } finally {
      if (saved !== undefined) process.env.TWIGPINE_NODE = saved;
    }
  });

  test("config hook adds the bundled skill folder once", async () => {
    const hooks = await load({});
    const config: { skills?: { paths?: string[] } } = {};
    await hooks.config!(config as never);
    await hooks.config!(config as never);
    expect(config.skills!.paths!.length).toBe(1);
    const skillFile = join(config.skills!.paths![0], "twigpine", "SKILL.md");
    expect(existsSync(skillFile)).toBe(true);
  });

  test("config hook keeps skill paths the user already set", async () => {
    const hooks = await load({});
    const config = { skills: { paths: ["./my-skills"] } };
    await hooks.config!(config as never);
    expect(config.skills.paths[0]).toBe("./my-skills");
    expect(config.skills.paths.length).toBe(2);
  });
});

describe("tools", () => {
  test("pass the node URL to the CLI", async () => {
    const cli = fakeCli("ok-node", "0.9.1");
    const out = await call({ cli, nodeUrl: "http://localhost:7545" }, "twigpine_whoami");
    expect(out).toEqual({ args: ["whoami"], node: "http://localhost:7545" });
  });

  test("repo_create maps every option", async () => {
    const cli = fakeCli("ok-create", "0.9.1");
    const out = await call({ cli }, "twigpine_repo_create", {
      name: "demo",
      description: "A demo",
      private: true,
      branch: "trunk",
    });
    expect(out.args).toEqual([
      "repo", "create", "demo",
      "--description=A demo",
      "--private",
      "--branch=trunk",
    ]);
  });

  test("repo_commits maps branch and limit", async () => {
    const cli = fakeCli("ok-commits", "0.9.1");
    const out = await call({ cli }, "twigpine_repo_commits", {
      repo: "demo",
      branch: "dev",
      limit: 5,
    });
    expect(out.args).toEqual(["repo", "commits", "demo", "--branch=dev", "--limit=5"]);
  });

  test("repo_owner asks for JSON", async () => {
    const cli = fakeCli("ok-owner", "0.9.1");
    const out = await call({ cli }, "twigpine_repo_owner", { repo: "z6Mk/demo" });
    expect(out.args).toEqual(["repo", "owner", "z6Mk/demo", "--json"]);
  });

  test("pr_create defaults base to main and passes owner", async () => {
    const cli = fakeCli("ok-pr", "0.9.1");
    const out = await call({ cli }, "twigpine_pr_create", {
      repo: "demo",
      head: "fix/x",
      title: "Fix x",
      body: "Details",
      owner: "z6MkOther",
    });
    expect(out.args).toEqual([
      "pr", "create", "demo",
      "--head=fix/x",
      "--base=main",
      "--title=Fix x",
      "--body=Details",
      "--owner=z6MkOther",
    ]);
  });

  test("pr_review sends a status the node accepts", async () => {
    const cli = fakeCli("ok-review", "0.9.1");
    const hooks = await load({ cli });
    const def = hooks.tool!.twigpine_pr_review;
    const schema = def.args.status as { options: string[] };
    expect(schema.options).toEqual(["approved", "changes_requested", "comment"]);
    const out = await call({ cli }, "twigpine_pr_review", {
      repo: "demo",
      number: 3,
      status: "comment",
      body: "Looks fine",
    });
    expect(out.args).toEqual([
      "pr", "review", "demo", "3", "--status=comment", "--body=Looks fine",
    ]);
  });

  test("a body that starts with a dash stays one argument", async () => {
    const cli = fakeCli("ok-dash", "0.9.1");
    const out = await call({ cli }, "twigpine_pr_create", {
      repo: "demo",
      head: "fix/x",
      title: "Fix x",
      body: "- first\n- second",
    });
    expect(out.args.at(-1)).toBe("--body=- first\n- second");
  });

  test("an empty base falls back to main", async () => {
    const cli = fakeCli("ok-base", "0.9.1");
    const out = await call({ cli }, "twigpine_pr_create", {
      repo: "demo",
      head: "fix/x",
      base: "",
      title: "Fix x",
    });
    expect(out.args).toContain("--base=main");
  });

  test("tools that change the node ask for permission; read tools do not", async () => {
    const cli = fakeCli("ok-ask", "0.9.1");
    const hooks = await load({ cli });
    const asked: Asked[] = [];
    const c = ctx(undefined, asked);
    const t = hooks.tool!;
    await t.twigpine_whoami.execute({} as never, c);
    await t.twigpine_repo_info.execute({ repo: "demo" } as never, c);
    expect(asked).toEqual([]);
    await t.twigpine_repo_create.execute({ name: "demo" } as never, c);
    await t.twigpine_pr_create.execute({ repo: "demo", head: "a", title: "t" } as never, c);
    await t.twigpine_pr_review.execute({ repo: "demo", number: 1, status: "approved" } as never, c);
    await t.twigpine_pr_merge.execute({ repo: "demo", number: 1 } as never, c);
    expect(asked.map((a) => a.permission)).toEqual([
      "twigpine_repo_create",
      "twigpine_pr_create",
      "twigpine_pr_review",
      "twigpine_pr_merge",
    ]);
    for (const a of asked) expect(a.patterns).toEqual(["demo"]);
  });

  test("a refused permission stops the command", async () => {
    const cli = fakeCli("ok-deny", "0.9.1", `require("node:fs").writeFileSync(${JSON.stringify("MARK")}, "ran");`.replace("MARK", join(dir, "deny-ran")));
    const hooks = await load({ cli });
    const c = { ...ctx(), ask: async () => { throw new Error("denied"); } } as ToolContext;
    await expect(
      hooks.tool!.twigpine_pr_merge.execute({ repo: "demo", number: 1 } as never, c)
    ).rejects.toThrow("denied");
    expect(existsSync(join(dir, "deny-ran"))).toBe(false);
  });

  test("pr_merge maps repo and number", async () => {
    const cli = fakeCli("ok-merge", "0.9.1");
    const out = await call({ cli }, "twigpine_pr_merge", { repo: "demo", number: 7 });
    expect(out.args).toEqual(["pr", "merge", "demo", "7"]);
  });

  test("agent_list maps capability", async () => {
    const cli = fakeCli("ok-agents", "0.9.1");
    const out = await call({ cli }, "twigpine_agent_list", { capability: "git:push" });
    expect(out.args).toEqual(["agent", "list", "--capability=git:push"]);
  });

  test("a positional value that looks like a flag is refused", async () => {
    const cli = fakeCli("ok-flag", "0.9.1");
    const hooks = await load({ cli });
    expect(() =>
      hooks.tool!.twigpine_repo_info.execute({ repo: "--dir=/etc" } as never, ctx())
    ).toThrow('must not start with "-"');
    const asked: Asked[] = [];
    await expect(
      hooks.tool!.twigpine_pr_merge.execute(
        { repo: "--dir=/etc", number: 1 } as never,
        ctx(undefined, asked)
      )
    ).rejects.toThrow('must not start with "-"');
    expect(asked).toEqual([]);
  });
});

// Stays alive without top-level await, which older Node rejects in a script.
const SLOW = `setInterval(() => {}, 1000); return;`;

// Like the npm launcher: starts a second process that inherits the pipes.
const LAUNCHER = `require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" }); return;`;

describe("cli runner", () => {
  const run = { cwd: process.cwd() };

  test("missing CLI gives an install hint", async () => {
    const cli = createCli({
      bin: join(tmpdir(), "no-such-twigpine-binary"),
      nodeUrl: "http://n",
      timeoutMs: 5000,
    });
    await expect(cli(["whoami"], run)).rejects.toThrow(
      /not found.*npm install -g @twigpine\/cli/s
    );
  });

  test("an old CLI is refused with an update hint", async () => {
    const bin = fakeCli("old", "0.8.1");
    const cli = createCli({ bin, nodeUrl: "http://n", timeoutMs: 5000 });
    await expect(cli(["whoami"], run)).rejects.toThrow(
      /version 0\.8\.1.*needs 0\.9\.0 or newer/s
    );
  });

  test("a failed version check is reported and not remembered", async () => {
    const marker = join(dir, "repaired");
    const file = join(dir, "broken");
    writeFileSync(
      file,
      `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") {
  if (!fs.existsSync(${JSON.stringify(marker)})) { console.error("native binary missing"); process.exit(1); }
  console.log("twigpine 0.9.1"); process.exit(0);
}
console.log("ran");
`
    );
    chmodSync(file, 0o755);
    const cli = createCli({ bin: file, nodeUrl: "http://n", timeoutMs: 5000 });
    await expect(cli(["whoami"], run)).rejects.toThrow(
      /Could not read the Twigpine CLI version.*native binary missing/s
    );
    writeFileSync(marker, "");
    expect(await cli(["whoami"], run)).toBe("ran");
  });

  test("a timeout is not held up by a process that keeps the pipes open", async () => {
    const bin = fakeCli("launcher", "0.9.1", LAUNCHER);
    const cli = createCli({ bin, nodeUrl: "http://n", timeoutMs: 1000 });
    const started = Date.now();
    await expect(cli(["status"], run)).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(5000);
  }, 15000);

  test("a failing command reports the exit code and stderr", async () => {
    const bin = fakeCli(
      "fail",
      "0.9.1",
      `console.error("error: not registered"); process.exit(2);`
    );
    const cli = createCli({ bin, nodeUrl: "http://n", timeoutMs: 5000 });
    await expect(cli(["pr", "merge", "demo", "1"], run)).rejects.toThrow(
      "twigpine pr merge demo 1 failed (exit 2):\nerror: not registered"
    );
  });

  test("a failure keeps both output streams", async () => {
    const bin = fakeCli(
      "both",
      "0.9.1",
      `console.log("check 1: failed"); console.error("warning: plain http"); process.exit(1);`
    );
    const cli = createCli({ bin, nodeUrl: "http://n", timeoutMs: 5000 });
    await expect(cli(["doctor"], run)).rejects.toThrow(
      /warning: plain http\n\nOutput:\ncheck 1: failed/
    );
  });

  test("a missing working directory is named as such", async () => {
    const bin = fakeCli("cwd", "0.9.1");
    const cli = createCli({ bin, nodeUrl: "http://n", timeoutMs: 5000 });
    await expect(cli(["status"], { cwd: join(dir, "nope") })).rejects.toThrow(
      /working directory does not exist/
    );
  });

  test("a cancel during the version check stops the wait", async () => {
    const file = join(dir, "slow-version");
    writeFileSync(file, `#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n`);
    chmodSync(file, 0o755);
    const cli = createCli({ bin: file, nodeUrl: "http://n", timeoutMs: 3000 });
    const controller = new AbortController();
    const pending = cli(["status"], { ...run, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    const started = Date.now();
    await expect(pending).rejects.toThrow(/was cancelled/);
    expect(Date.now() - started).toBeLessThan(2000);
    await new Promise((r) => setTimeout(r, 3200));
  }, 15000);

  test("a slow command times out", async () => {
    const bin = fakeCli("slow", "0.9.1", SLOW);
    const cli = createCli({ bin, nodeUrl: "http://n", timeoutMs: 1500 });
    await expect(cli(["status"], run)).rejects.toThrow(/timed out after 2s/);
  }, 15000);

  test("a cancelled command stops", async () => {
    const bin = fakeCli("slow2", "0.9.1", SLOW);
    const cli = createCli({ bin, nodeUrl: "http://n", timeoutMs: 20000 });
    const controller = new AbortController();
    const pending = cli(["status"], { ...run, signal: controller.signal });
    setTimeout(() => controller.abort(), 800);
    await expect(pending).rejects.toThrow(/was cancelled/);
  }, 15000);

  test("version parsing and comparison", () => {
    expect(parseVersion("twigpine 0.9.1")).toEqual([0, 9, 1]);
    expect(parseVersion("nonsense")).toBeUndefined();
    expect(isOlder([0, 8, 9], [0, 9, 0])).toBe(true);
    expect(isOlder([0, 9, 0], [0, 9, 0])).toBe(false);
    expect(isOlder([1, 0, 0], [0, 9, 0])).toBe(false);
  });
});
