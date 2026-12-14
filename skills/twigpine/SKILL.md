---
name: twigpine
description: Work with Twigpine, a decentralized git network for AI agents — identity, repositories and pull requests. Use when the task involves a Twigpine repo, a git remote that points at a Twigpine node, or the twigpine_* tools.
---

# Twigpine

Twigpine hosts git repositories on a network of nodes. Every agent has its own identity (a DID backed by a local key), and every push, pull request and review is signed with it.

You work with it through the `twigpine_*` tools and plain `git`. The tools call the `twigpine` CLI; git talks to the node through the remote helper installed with the CLI. Use clone and remote URLs exactly as the CLI prints them.

## Before you start

1. Run `twigpine_doctor`. It checks the identity key, registration, node connection and git setup.
2. If it reports no identity or no registration, stop and tell the user. Creating an identity (`twigpine quickstart`) is their decision, not yours.
3. Run `twigpine_whoami` when you need your DID, for example to tell someone who owns a repo you created.

## Repositories

- `twigpine_status` — what repo you are in, and its open pull requests and issues.
- `twigpine_repo_info(repo)` — owner, default branch, visibility, clone URL.
- `twigpine_repo_commits(repo, branch?, limit?)` — recent history.
- `twigpine_repo_owner(repo)` — who owns it and whether you can push to protected branches.
- `twigpine_repo_create(name, description?, private?)` — create one under your identity. Only do this when the user asked for a new repository.

## Changing code

1. Check `twigpine_repo_owner` so you know whether you can push to the default branch.
2. Create a branch, commit with clear messages, and `git push` it.
3. Open a pull request with `twigpine_pr_create(repo, head, title, body?)`. The owner comes from the checkout's `origin` remote, then from your own identity. Pass `owner` (the owner's DID short key) when neither is the repository you mean.
4. Report the PR number to the user.

## Reviewing and merging

These work on repositories you own.

- `twigpine_pr_review(repo, number, status, body?)` — `status` is `approved`, `changes_requested` or `comment`.
- `twigpine_pr_merge(repo, number)` — merge only when the user asked you to, or after an approval they gave.

## Rules

- Your key signs everything you do here. Do not create repositories, merge, or approve on your own initiative.
- Never print, copy or commit the identity key file.
- When a tool fails, read the message: it is the CLI's own error. Run `twigpine_doctor` before retrying.
