import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import {
  impactInputSchema,
  READ_ONLY_ANNOTATIONS,
  reachabilityInputSchema,
  scanInputSchema,
  traceInputSchema,
  unusedInputSchema,
} from "./schemas.js";
import { executeSieveTool } from "./tools.js";
import { MCP_VERSION } from "./version.js";
import { createWorkspaceContext, type WorkspaceContext } from "./workspace.js";

export interface CreateSieveMcpServerOptions {
  /** Configured workspace root. Defaults to `SIEVE_MCP_ROOT` or `process.cwd()`. */
  workspaceRoot?: string;
  /** Server implementation name reported during MCP initialize. */
  name?: string;
  /** Server implementation version reported during MCP initialize. */
  version?: string;
}

export interface SieveMcpServerHandle {
  server: McpServer;
  context: WorkspaceContext;
}

/** Creates a read-only MCP server with all five Sieve tools registered. */
export function createSieveMcpServer(
  options: CreateSieveMcpServerOptions = {},
): SieveMcpServerHandle {
  const workspaceRoot = options.workspaceRoot ?? process.env["SIEVE_MCP_ROOT"] ?? process.cwd();
  const context = createWorkspaceContext(workspaceRoot);
  const server = new McpServer({
    name: options.name ?? "@zetilace/sieve-mcp",
    version: options.version ?? MCP_VERSION,
  });

  server.registerTool(
    "sieve_scan",
    {
      title: "Sieve scan",
      description:
        "Run a deterministic offline dependency graph and usage scan for a repository path inside the configured workspace root. Returns canonical SieveReport JSON.",
      inputSchema: scanInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => executeSieveTool("sieve_scan", args, context),
  );

  server.registerTool(
    "sieve_trace",
    {
      title: "Sieve trace",
      description:
        "Trace shortest transitive dependency paths and direct code usages for a package inside the configured workspace root. Returns deterministic JSON.",
      inputSchema: traceInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => executeSieveTool("sieve_trace", args, context),
  );

  server.registerTool(
    "sieve_unused",
    {
      title: "Sieve unused findings",
      description:
        "List unused declared, phantom, and indeterminate packages inside the configured workspace root. Returns deterministic JSON.",
      inputSchema: unusedInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => executeSieveTool("sieve_unused", args, context),
  );

  server.registerTool(
    "sieve_reachability",
    {
      title: "Sieve reachability",
      description:
        "Run boundary-aware vulnerability reachability proofs against a local offline intel SQLite cache inside the configured workspace root. Returns canonical SieveReport JSON.",
      inputSchema: reachabilityInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => executeSieveTool("sieve_reachability", args, context),
  );

  server.registerTool(
    "sieve_impact",
    {
      title: "Sieve change impact",
      description:
        "Diff two local .d.ts package API surfaces inside the configured workspace root and map breaking symbols to affected repository call sites. Returns canonical SieveReport JSON.",
      inputSchema: impactInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => executeSieveTool("sieve_impact", args, context),
  );

  return { server, context };
}

/** Connects the read-only Sieve MCP server to stdio transport. */
export async function startSieveMcpServer(
  options: CreateSieveMcpServerOptions = {},
): Promise<McpServer> {
  const { server } = createSieveMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
