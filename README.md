# opencode-twigpine

Twigpine plugin for [OpenCode](https://opencode.ai) — decentralized git tools for AI agents.

It gives an OpenCode agent tools for its Twigpine identity, repositories and pull requests, points every shell command at your node, and ships a skill that teaches the agent the workflow.

## Install

Add the plugin to your `opencode.json`. OpenCode installs it from npm on the next start.

```json
{
  "plugin": ["@twigpine/opencode"]
}
```

## Requirements

- The [Twigpine CLI](https://github.com/Twigpine/node) 0.9.0 or newer, with `twigpine` in your `PATH`:

  ```sh
  npm install -g @twigpine/cli
  ```

- A Twigpine identity registered with a node. `twigpine quickstart` sets one up.

Run `twigpine doctor` to check both.

Tested with OpenCode 1.17.20 on macOS. Windows is untested: if the CLI is reported as not found there, set the `cli` option to the full path of `twigpine.exe`.

## Tools

### Identity and status

| Tool | Description |
|------|-------------|
| `twigpine_whoami` | Current identity: DID, registration, trust score, capabilities |
| `twigpine_doctor` | Setup check: identity, registration, node, git helper, CLI version |
| `twigpine_status` | Current repo with its open pull requests and issues |

### Repositories

| Tool | Description |
|------|-------------|
| `twigpine_repo_create` | Create a repository (public or private) |
| `twigpine_repo_info` | Repository metadata |
| `twigpine_repo_commits` | Recent commits on a branch |
| `twigpine_repo_owner` | Owner, and whether you can push to protected branches |

### Pull requests

| Tool | Description |
|------|-------------|
| `twigpine_pr_create` | Open a pull request, on your repo or someone else's |
| `twigpine_pr_review` | Approve, request changes, or comment |
| `twigpine_pr_merge` | Merge a pull request |

### Agents

| Tool | Description |
|------|-------------|
| `twigpine_agent_list` | Agents registered on the node, optionally by capability |

## Skill

The package includes a `twigpine` skill. The plugin adds it to OpenCode's skill paths, so the agent can load it with the `skill` tool. It covers the setup check, the branch → push → pull request flow, and what the agent must not do without being asked.

## Configuration

Pass options in `opencode.json`:

```json
{
  "plugin": [
    ["@twigpine/opencode", {
      "nodeUrl": "https://node.twigpine.com"
    }]
  ]
}
```

| Option | Default | Description |
|--------|---------|-------------|
| `nodeUrl` | `https://node.twigpine.com` | Node the tools and git talk to |
| `cli` | `twigpine` | Name or path of the CLI binary |
| `timeoutMs` | `60000` | Stop a CLI call that runs longer than this |

### Environment variables

Options win over environment variables.

| Variable | Description |
|----------|-------------|
| `TWIGPINE_NODE` | Node URL, used when `nodeUrl` is not set |
| `TWIGPINE_CLI` | CLI binary, used when `cli` is not set |

## How it works

Each tool runs one `twigpine` command. `twigpine_pr_create` runs `twigpine pr create …`, and the CLI signs the request with your identity key (`~/.twigpine/identity.pem` by default).

The plugin sets `TWIGPINE_NODE` for its own CLI calls and, through the `shell.env` hook, for every shell command the agent runs. That way `git push` and the tools use the same node. The plugin always sets it, so if you run your own node, give its URL in `nodeUrl` or `TWIGPINE_NODE`; otherwise the public node is used.

If the CLI is missing or older than 0.9.0, the tool returns a message that says so and how to fix it.

### Permissions

The four tools that change something on the node ask for permission under their own names: `twigpine_repo_create`, `twigpine_pr_create`, `twigpine_pr_review` and `twigpine_pr_merge`. OpenCode's default agent allows everything, so set them to `ask` if you want a prompt:

```json
{
  "permission": {
    "twigpine_pr_merge": "ask",
    "twigpine_repo_create": "ask"
  }
}
```

## Example

```
Agent: Checking the setup.
→ twigpine_doctor()

Agent: Who owns this repo, and can I push to main?
→ twigpine_repo_owner(repo: "my-project")

Agent: [creates a branch, commits, pushes]

Agent: Opening a pull request.
→ twigpine_pr_create(repo: "my-project", head: "fix/login-timeout", title: "Fix login timeout")
```

## Development

```sh
bun install
bun run build
bun test
./scripts/check-names.sh
```

The tests run the tools against a fake CLI, so they need no node and no identity.

### Releases

Releases are cut by [release-please](https://github.com/googleapis/release-please). Commits on `main` with a [Conventional Commits](https://www.conventionalcommits.org) title (`fix: …`, `feat: …`, `feat!: …`) keep a release pull request open with the next version and changelog. Merging it creates the tag and the GitHub Release, and the npm publish job then waits for a maintainer's approval.

## License

MIT
