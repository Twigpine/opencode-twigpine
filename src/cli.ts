import { spawn } from "node:child_process";

export const DEFAULT_NODE_URL = "https://node.twigpine.com";
export const DEFAULT_CLI = "twigpine";
export const DEFAULT_TIMEOUT_MS = 60_000;
/** Oldest CLI release that ships the `twigpine` command and reads TWIGPINE_NODE. */
export const MIN_CLI_VERSION = "0.9.0";
export const INSTALL_HINT = "Install it with: npm install -g @twigpine/cli";

export type CliOptions = {
  /** CLI binary name or path. */
  bin: string;
  /** Node URL passed to every CLI call as TWIGPINE_NODE. */
  nodeUrl: string;
  /** Kill a CLI call that runs longer than this. */
  timeoutMs: number;
};

export type RunContext = {
  cwd: string;
  signal?: AbortSignal;
};

export type Cli = (args: string[], ctx: RunContext) => Promise<string>;

type RawResult = { code: number | null; stdout: string; stderr: string };

function runRaw(
  bin: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal }
): Promise<RawResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error(`${bin} ${args.join(" ")} was cancelled`));
      return;
    }

    const child = spawn(bin, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let stopped: "timeout" | "cancelled" | undefined;

    const stop = (why: "timeout" | "cancelled") => {
      stopped = why;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => stop("timeout"), opts.timeoutMs);
    const onAbort = () => stop("cancelled");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    };

    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));

    child.on("error", (err: NodeJS.ErrnoException) => {
      cleanup();
      if (err.code === "ENOENT") {
        reject(
          new Error(
            `The Twigpine CLI was not found (tried "${bin}"). ${INSTALL_HINT}, or set TWIGPINE_CLI to its path.`
          )
        );
        return;
      }
      reject(new Error(`could not start ${bin}: ${err.message}`));
    });

    child.on("close", (code) => {
      cleanup();
      if (stopped === "timeout") {
        reject(
          new Error(
            `${bin} ${args.join(" ")} timed out after ${Math.round(opts.timeoutMs / 1000)}s`
          )
        );
        return;
      }
      if (stopped === "cancelled") {
        reject(new Error(`${bin} ${args.join(" ")} was cancelled`));
        return;
      }
      resolve({ code, stdout, stderr });
    });
  });
}

/** Parse "twigpine 0.9.1" (or a bare "0.9.1") into [major, minor, patch]. */
export function parseVersion(text: string): [number, number, number] | undefined {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isOlder(
  a: [number, number, number],
  b: [number, number, number]
): boolean {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/**
 * Build a runner for the Twigpine CLI. The first call checks that the CLI is
 * installed and new enough; a passed check is remembered, a failed one is
 * retried on the next call so installing the CLI mid-session works.
 */
export function createCli(options: CliOptions): Cli {
  const env = { ...process.env, TWIGPINE_NODE: options.nodeUrl };
  let checked: Promise<void> | undefined;

  const check = (cwd: string): Promise<void> => {
    checked ??= (async () => {
      const res = await runRaw(options.bin, ["--version"], {
        cwd,
        env,
        timeoutMs: options.timeoutMs,
      });
      const found = parseVersion(res.stdout);
      const min = parseVersion(MIN_CLI_VERSION)!;
      if (found && isOlder(found, min)) {
        throw new Error(
          `The Twigpine CLI at "${options.bin}" is version ${found.join(".")}, but this plugin needs ${MIN_CLI_VERSION} or newer. Update it with: npm install -g @twigpine/cli`
        );
      }
    })().catch((err) => {
      checked = undefined;
      throw err;
    });
    return checked;
  };

  return async (args, ctx) => {
    await check(ctx.cwd);
    const res = await runRaw(options.bin, args, {
      cwd: ctx.cwd,
      env,
      timeoutMs: options.timeoutMs,
      signal: ctx.signal,
    });
    if (res.code !== 0) {
      const detail = (res.stderr.trim() || res.stdout.trim() || "no output").trim();
      throw new Error(
        `twigpine ${args.join(" ")} failed (exit ${res.code}):\n${detail}`
      );
    }
    return res.stdout.trim();
  };
}
