import type { Context, MiddlewareHandler } from "hono";
import type { ProjectRole } from "@aif/shared";
import { findProjectByTaskId, findProjectMembership } from "@aif/data";
import { getParticipantAuth, type ParticipantApiEnv } from "./participantAuth.js";

const ROLE_RANK: Record<ProjectRole, number> = {
  viewer: 0,
  product: 1,
  engineer: 2,
  project_admin: 3,
};

export function resolveProjectRole(
  c: Context<ParticipantApiEnv>,
  projectId: string,
): ProjectRole | null {
  const auth = getParticipantAuth(c);
  if (auth.mode === "disabled" || auth.mode === "internal") return "project_admin";
  if (auth.session?.participant.role === "admin") return "project_admin";
  const participantId = auth.session?.participant.id;
  if (!participantId) return null;
  return findProjectMembership(projectId, participantId)?.role ?? null;
}

export function hasProjectRole(
  c: Context<ParticipantApiEnv>,
  projectId: string,
  minimumRole: ProjectRole,
): boolean {
  const role = resolveProjectRole(c, projectId);
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[minimumRole];
}

function projectIdForRequest(c: Context<ParticipantApiEnv>): string | null {
  const projectPath = /^\/projects\/([^/]+)/.exec(c.req.path)?.[1];
  if (projectPath && projectPath !== "overview") return projectPath;
  if (c.req.path === "/tasks") return c.req.query("projectId") ?? null;
  const taskId = /^\/tasks\/([^/]+)/.exec(c.req.path)?.[1];
  return taskId ? (findProjectByTaskId(taskId)?.id ?? null) : null;
}

export function projectScopeAuthorization(): MiddlewareHandler<ParticipantApiEnv> {
  return async (c, next) => {
    const auth = getParticipantAuth(c);
    if (auth.mode === "disabled" || auth.mode === "internal") {
      await next();
      return;
    }
    const projectId = projectIdForRequest(c);
    if (!projectId) {
      await next();
      return;
    }
    const role = resolveProjectRole(c, projectId);
    if (!role) {
      return c.json({ error: "Project access required", code: "forbidden" }, 403);
    }
    const unsafe = c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.method !== "OPTIONS";
    if (unsafe) {
      const minimumRole: ProjectRole =
        c.req.path.includes("/intake/") ||
        c.req.path.includes("/triage/decisions/") ||
        /\/tasks\/[^/]+\/comments$/.test(c.req.path)
          ? "product"
          : c.req.path.startsWith("/tasks/")
            ? "engineer"
            : "project_admin";
      if (ROLE_RANK[role] < ROLE_RANK[minimumRole]) {
        return c.json({ error: `${minimumRole} project access required`, code: "forbidden" }, 403);
      }
    }
    await next();
  };
}
