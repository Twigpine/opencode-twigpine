import { tool, type ToolContext, type ToolDefinition } from "@opencode-ai/plugin";
import type { Cli } from "./cli.js";

// Use the Zod instance bundled with the plugin to avoid version mismatches
const z = tool.schema;

/**
 * A value passed to the CLI as a positional argument. A leading "-" would be
 * read as a flag, so it is refused before the CLI runs.
 */
function positional(label: string, value: string): string {
  if (value.startsWith("-")) {
    throw new Error(`${label} must not start with "-" (got "${value}")`);
  }
  return value;
}

const repoName = z.string().min(1).describe("Repository name (e.g. 'my-project')");
const prNumber = z.number().int().positive().describe("Pull request number");

export function createTools(cli: Cli): Record<string, ToolDefinition> {
  const run = (args: string[], ctx: ToolContext) =>
    cli(args, { cwd: ctx.directory, signal: ctx.abort });

  return {
    // ── Identity & status ───────────────────────────────────────────────────

    twigpine_whoami: tool({
      description:
        "Show the current Twigpine identity: DID, and on the configured node its registration, trust score, capabilities and repo count.",
      args: {},
      execute: (_args, ctx) => run(["whoami"], ctx),
    }),

    twigpine_doctor: tool({
      description:
        "Check the Twigpine setup: identity key, registration, node connectivity, git remote helper and CLI version. Run this first when something fails.",
      args: {},
      execute: (_args, ctx) => run(["doctor"], ctx),
    }),

    twigpine_status: tool({
      description:
        "Snapshot of the current context: identity, node, the Twigpine repo in the working directory, and its open pull requests and issues.",
      args: {},
      execute: (_args, ctx) => run(["status"], ctx),
    }),

    // ── Repositories ────────────────────────────────────────────────────────

    twigpine_repo_create: tool({
      description:
        "Create a new Twigpine repository owned by the current identity. Returns the clone URL.",
      args: {
        name: repoName,
        description: z
          .string()
          .optional()
          .describe("Short description of the repository"),
        private: z
          .boolean()
          .optional()
          .describe("Create the repository as private (default: public)"),
        branch: z
          .string()
          .optional()
          .describe("Default branch name (default: main)"),
      },
      execute: (args, ctx) => {
        const cmd = ["repo", "create", positional("name", args.name)];
        if (args.description) cmd.push("--description", args.description);
        if (args.private) cmd.push("--private");
        if (args.branch) cmd.push("--branch", args.branch);
        return run(cmd, ctx);
      },
    }),

    twigpine_repo_info: tool({
      description:
        "Get metadata for a Twigpine repository (owner, description, default branch, visibility, clone URL).",
      args: { repo: repoName },
      execute: (args, ctx) =>
        run(["repo", "info", positional("repo", args.repo)], ctx),
    }),

    twigpine_repo_commits: tool({
      description: "List recent commits on a branch of a Twigpine repository.",
      args: {
        repo: repoName,
        branch: z.string().optional().describe("Branch name (default: main)"),
        limit: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Maximum number of commits (default: 20)"),
      },
      execute: (args, ctx) => {
        const cmd = ["repo", "commits", positional("repo", args.repo)];
        if (args.branch) cmd.push("--branch", args.branch);
        if (args.limit) cmd.push("--limit", String(args.limit));
        return run(cmd, ctx);
      },
    }),

    twigpine_repo_owner: tool({
      description:
        "Check who owns a repository and whether the current identity can push to its protected branches. Returns JSON.",
      args: {
        repo: z
          .string()
          .min(1)
          .describe("Repository name, or owner/repo for someone else's"),
      },
      execute: (args, ctx) =>
        run(["repo", "owner", positional("repo", args.repo), "--json"], ctx),
    }),

    // ── Pull requests ───────────────────────────────────────────────────────

    twigpine_pr_create: tool({
      description:
        "Open a pull request on a Twigpine repository. Push the head branch first. Returns the PR number.",
      args: {
        repo: repoName,
        head: z.string().min(1).describe("Source branch with your changes"),
        base: z.string().optional().describe("Target branch (default: main)"),
        title: z.string().min(1).describe("PR title"),
        body: z.string().optional().describe("PR description"),
        owner: z
          .string()
          .optional()
          .describe(
            "Repo owner's DID short key. Set it to open a PR on someone else's repository (default: your own)"
          ),
      },
      execute: (args, ctx) => {
        const cmd = [
          "pr",
          "create",
          positional("repo", args.repo),
          "--head",
          args.head,
          "--base",
          args.base ?? "main",
          "--title",
          args.title,
        ];
        if (args.body) cmd.push("--body", args.body);
        if (args.owner) cmd.push("--owner", args.owner);
        return run(cmd, ctx);
      },
    }),

    twigpine_pr_review: tool({
      description:
        "Review a pull request on one of your repositories: approve it, request changes, or leave a comment.",
      args: {
        repo: repoName,
        number: prNumber,
        status: z
          .enum(["approved", "changes_requested", "comment"])
          .describe("Review verdict"),
        body: z.string().optional().describe("Review text"),
      },
      execute: (args, ctx) => {
        const cmd = [
          "pr",
          "review",
          positional("repo", args.repo),
          String(args.number),
          "--status",
          args.status,
        ];
        if (args.body) cmd.push("--body", args.body);
        return run(cmd, ctx);
      },
    }),

    twigpine_pr_merge: tool({
      description: "Merge a pull request on one of your repositories.",
      args: { repo: repoName, number: prNumber },
      execute: (args, ctx) =>
        run(
          ["pr", "merge", positional("repo", args.repo), String(args.number)],
          ctx
        ),
    }),

    // ── Agents ──────────────────────────────────────────────────────────────

    twigpine_agent_list: tool({
      description:
        "List the agents registered on the configured Twigpine node, optionally only those with a given capability.",
      args: {
        capability: z
          .string()
          .optional()
          .describe("Only agents with this capability (e.g. 'git:push')"),
      },
      execute: (args, ctx) => {
        const cmd = ["agent", "list"];
        if (args.capability) cmd.push("--capability", args.capability);
        return run(cmd, ctx);
      },
    }),
  };
}
