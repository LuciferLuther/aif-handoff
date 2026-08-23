import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { INTAKE_SOURCE_TYPES } from "@aif/shared";
import { createParkedIntake, findProjectById, findTaskById, toTaskResponse } from "@aif/data";
import { rateLimitError, validationError } from "../middleware/errorHandler.js";
import { compactTaskResponse } from "../utils/compactResponse.js";
import { broadcastTaskChange } from "../utils/broadcast.js";
import { registerMcpTool, type ToolContext } from "./index.js";

const inputSchema: Record<string, z.ZodTypeAny> = {
  projectId: z.string().trim().min(1).max(200),
  sourceType: z.enum(INTAKE_SOURCE_TYPES),
  sourceId: z.string().trim().min(1).max(500).optional(),
  sourceUrl: z.string().url().max(2_048).nullable().optional(),
  title: z.string().trim().min(1).max(500),
  selectedContextSummary: z.string().max(100_000).optional(),
  goal: z.string().max(20_000).optional(),
  constraints: z.string().max(20_000).optional(),
  expectedProof: z.string().max(20_000).optional(),
  repositoryOwner: z.string().trim().min(1).max(200).optional(),
  repositoryName: z.string().trim().min(1).max(200).optional(),
  pullRequestNumber: z.number().int().positive().optional(),
  sourceAuthor: z
    .object({
      id: z.string().trim().min(1).max(200).optional(),
      login: z.string().trim().min(1).max(200).optional(),
      displayName: z.string().trim().min(1).max(200).optional(),
    })
    .strict()
    .optional(),
};

interface CreateIntakeArgs {
  projectId: string;
  sourceType: (typeof INTAKE_SOURCE_TYPES)[number];
  sourceId?: string;
  sourceUrl?: string | null;
  title: string;
  selectedContextSummary?: string;
  goal?: string;
  constraints?: string;
  expectedProof?: string;
  repositoryOwner?: string;
  repositoryName?: string;
  pullRequestNumber?: number;
  sourceAuthor?: { id?: string; login?: string; displayName?: string };
}

export function register(server: McpServer, context: ToolContext): void {
  registerMcpTool(
    server,
    "handoff_create_intake",
    "Park a task, request, bug, goal, or selected chat handoff for AI triage",
    inputSchema,
    async (rawArgs) => {
      if (!context.rateLimiter.check("handoff_create_intake", "write")) {
        throw rateLimitError("handoff_create_intake");
      }
      const args = rawArgs as CreateIntakeArgs;
      if (!findProjectById(args.projectId)) {
        throw validationError(`Project not found: ${args.projectId}`, {
          projectId: ["Project does not exist"],
        });
      }
      if (
        (args.sourceType === "github_issue" || args.sourceType === "github_pull_request") &&
        (!args.sourceId ||
          !args.repositoryOwner ||
          !args.repositoryName ||
          (args.sourceType === "github_pull_request" && !args.pullRequestNumber))
      ) {
        throw validationError("GitHub intake requires stable repository identity", {
          sourceId: ["Required for GitHub intake"],
          repositoryOwner: ["Required for GitHub intake"],
          repositoryName: ["Required for GitHub intake"],
          ...(args.sourceType === "github_pull_request"
            ? { pullRequestNumber: ["Required for pull request intake"] }
            : {}),
        });
      }
      const result = createParkedIntake({
        envelope: args,
        sourceNamespace: "mcp",
        accountScope: `project:${args.projectId}`,
        submissionPrincipal: { kind: "connector", id: "mcp" },
        actor: { kind: "agent", id: "mcp", displayNameSnapshot: "MCP" },
      });
      const task = findTaskById(result.taskId);
      if (!task) throw new McpError(ErrorCode.InternalError, "Intake task was not persisted");
      const compact = compactTaskResponse(toTaskResponse(task));
      if (result.created) {
        void broadcastTaskChange(task.id, "task:moved", {
          title: task.title,
          toStatus: "backlog",
        });
      }
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ created: result.created, task: compact }),
          },
        ],
      };
    },
  );
}
