import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

export const DEFAULT_NODE_URL = "https://node.twigpine.com";
export const DEFAULT_CLI = "twigpine";
export const DEFAULT_TIMEOUT_MS = 60_000;
/** First CLI release published as the `@twigpine/cli` npm package, which the install hint names. */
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

const MAY_HAVE_RUN =
  "If it changes something on the node, check whether it took effect before retrying.";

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

    // On POSIX the CLI gets its own process group, so a stop reaches the
    // native binary behind the npm launcher and not only the launcher.
    const ownGroup = process.platform !== "win32";
    const child = spawn(bin, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: ownGroup,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const killTree = () => {
      try {
        if (ownGroup && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // already gone
      }
    };

    // Settle right away: a process that keeps the pipes open must not hold
    // the tool call past its timeout.
    const stop = (why: "timeout" | "cancelled") => {
      if (settled) return;
      settled = true;
      cleanup();
      killTree();
      child.stdout.destroy();
      child.stderr.destroy();
      reject(
        new Error(
          why === "timeout"
            ? `${bin} ${args.join(" ")} timed out after ${Math.round(opts.timeoutMs / 1000)}s and was stopped. ${MAY_HAVE_RUN}`
            : `${bin} ${args.join(" ")} was cancelled. ${MAY_HAVE_RUN}`
        )
      );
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
      if (settled) return;
      settled = true;
      cleanup();
      if (err.code === "ENOENT" && !existsSync(opts.cwd)) {
        reject(new Error(`The working directory does not exist: ${opts.cwd}`));
        return;
      }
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
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ code, stdout, stderr });
    });
  });
}

/**
 * Wait for `work`, but stop waiting when the signal fires. `work` itself keeps
 * running, since other callers may share it.
 */
function orAborted<T>(work: Promise<T>, signal: AbortSignal | undefined, what: string): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const fail = () => reject(new Error(`${what} was cancelled`));
    if (signal.aborted) {
      work.catch(() => {});
      fail();
      return;
    }
    signal.addEventListener("abort", fail, { once: true });
    const done = () => signal.removeEventListener("abort", fail);
    work.then(
      (value) => {
        done();
        resolve(value);
      },
      (err) => {
        done();
        reject(err);
      }
    );
  });
}

/** Both output streams of a failed command, labelled when both have text. */
function failureDetail(stdout: string, stderr: string): string {
  const out = stdout.trim();
  const err = stderr.trim();
  if (out && err) return `${err}\n\nOutput:\n${out}`;
  return err || out || "no output";
}

function exitText(code: number | null): string {
  return code === null ? "stopped by a signal" : `exit ${code}`;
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
      const found = res.code === 0 ? parseVersion(res.stdout) : undefined;
      if (!found) {
        const detail = failureDetail(res.stdout, res.stderr);
        throw new Error(
          `Could not read the Twigpine CLI version from "${options.bin} --version" (${exitText(res.code)}):\n${detail}\n${INSTALL_HINT}, or set TWIGPINE_CLI to its path.`
        );
      }
      const min = parseVersion(MIN_CLI_VERSION)!;
      if (isOlder(found, min)) {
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
    // The version check is shared between calls, so a cancel stops this
    // caller's wait without stopping the check itself.
    await orAborted(check(ctx.cwd), ctx.signal, `${options.bin} ${args.join(" ")}`);
    const res = await runRaw(options.bin, args, {
      cwd: ctx.cwd,
      env,
      timeoutMs: options.timeoutMs,
      signal: ctx.signal,
    });
    if (res.code !== 0) {
      throw new Error(
        `twigpine ${args.join(" ")} failed (${exitText(res.code)}):\n${failureDetail(res.stdout, res.stderr)}`
      );
    }
    return res.stdout.trim();
  };
}
