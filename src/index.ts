import { fileURLToPath } from "node:url";
import type { Plugin, PluginModule } from "@opencode-ai/plugin";
import {
  createCli,
  DEFAULT_CLI,
  DEFAULT_NODE_URL,
  DEFAULT_TIMEOUT_MS,
} from "./cli.js";
import { createTools } from "./tools.js";

/** The `skills/` folder shipped next to `dist/` in the published package. */
const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

const server: Plugin = async (_input, options) => {
  const nodeUrl =
    text(options?.nodeUrl) ?? text(process.env.TWIGPINE_NODE) ?? DEFAULT_NODE_URL;
  const bin = text(options?.cli) ?? text(process.env.TWIGPINE_CLI) ?? DEFAULT_CLI;
  const timeoutMs = positiveNumber(options?.timeoutMs) ?? DEFAULT_TIMEOUT_MS;

  const cli = createCli({ bin, nodeUrl, timeoutMs });

  return {
    // Make the bundled skill visible to OpenCode's skill tool.
    // The plugin package's Config type predates the `skills` key, so it is
    // typed here.
    config: async (config) => {
      const withSkills = config as { skills?: { paths?: string[] } };
      const skills = (withSkills.skills ??= {});
      const paths = (skills.paths ??= []);
      if (!paths.includes(SKILLS_DIR)) paths.push(SKILLS_DIR);
    },

    // Point git push/pull and the CLI at the same node in every shell command.
    "shell.env": async (_input, output) => {
      output.env.TWIGPINE_NODE = nodeUrl;
    },

    tool: createTools(cli),
  };
};

const plugin: PluginModule = {
  id: "opencode-twigpine",
  server,
};

export default plugin;
