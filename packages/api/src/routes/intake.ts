import { Hono } from "hono";
import {
  answerTriageDecision,
  buildBacklogTriageSnapshot,
  createParkedIntake,
  findParticipantById,
  findProjectById,
  findTaskById,
  listProjectMemberships,
  listTaskListItems,
  listTriageDecisionGroups,
  setProjectMembership,
  toTaskResponse,
} from "@aif/data";
import { jsonValidator } from "../middleware/zodValidator.js";
import { getParticipantAuth, type ParticipantApiEnv } from "../middleware/participantAuth.js";
import { hasProjectRole } from "../middleware/projectAccess.js";
import {
  intakeEnvelopeSchema,
  setProjectMembershipSchema,
  triageDecisionAnswerSchema,
} from "../schemas.js";
import { broadcast } from "../ws.js";

const SOURCE_NAMESPACES = {
  aif: "aif",
  codex: "codex",
  claude: "claude",
} as const;

type SourceSystem = keyof typeof SOURCE_NAMESPACES;

export const intakeRouter = new Hono<ParticipantApiEnv>();

function sourceSystem(value: string): SourceSystem | null {
  return value === "aif" || value === "codex" || value === "claude" ? value : null;
}

intakeRouter.post("/:projectId/intake/:sourceSystem", jsonValidator(intakeEnvelopeSchema), (c) => {
  const projectId = c.req.param("projectId");
  const source = sourceSystem(c.req.param("sourceSystem"));
  if (!source) return c.json({ error: "Unsupported intake source", code: "invalid_source" }, 400);
  if (!findProjectById(projectId)) {
    return c.json({ error: "Project not found", code: "not_found" }, 404);
  }
  if (!hasProjectRole(c, projectId, "product")) {
    return c.json({ error: "Project intake access required", code: "forbidden" }, 403);
  }
  const auth = getParticipantAuth(c);
  const participant = auth.session?.participant;
  const principalId = participant?.id ?? "participants-disabled";
  const displayName = participant?.displayName ?? "Local operator";
  const body = c.req.valid("json");
  const result = createParkedIntake({
    envelope: { ...body, projectId },
    sourceNamespace: SOURCE_NAMESPACES[source],
    accountScope: `participant:${principalId}`,
    submissionPrincipal: {
      kind: "participant",
      id: principalId,
      displayName,
    },
    actor: {
      kind: participant ? "participant" : "system",
      id: participant?.id ?? null,
      displayNameSnapshot: displayName,
    },
  });
  const task = findTaskById(result.taskId);
  if (!task) return c.json({ error: "Intake task was not persisted" }, 500);
  const response = toTaskResponse(task);
  if (result.created) {
    broadcast({ type: "task:created", payload: response });
  }
  return c.json({ created: result.created, task: response }, result.created ? 201 : 200);
});

intakeRouter.get("/:projectId/memberships", (c) => {
  const projectId = c.req.param("projectId");
  if (!hasProjectRole(c, projectId, "project_admin")) {
    return c.json({ error: "Project administrator access required", code: "forbidden" }, 403);
  }
  return c.json(listProjectMemberships(projectId));
});

intakeRouter.get("/:projectId/triage", (c) => {
  const projectId = c.req.param("projectId");
  if (!findProjectById(projectId)) {
    return c.json({ error: "Project not found", code: "not_found" }, 404);
  }
  if (!hasProjectRole(c, projectId, "viewer")) {
    return c.json({ error: "Project access required", code: "forbidden" }, 403);
  }
  const targetTaskIds = new Set(buildBacklogTriageSnapshot(projectId).targetTaskIds);
  const tasks = listTaskListItems(projectId)
    .filter((task) => targetTaskIds.has(task.id))
    .map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      position: task.position,
      paused: task.paused,
      triageDisposition: task.triageDisposition,
      triageReason: task.triageReason,
      triageConfidence: task.triageConfidence,
    }));
  return c.json({
    health: {
      ready: tasks.filter((task) => task.triageDisposition === "ready").length,
      needsInformation: tasks.filter((task) => task.triageDisposition === "needs_information")
        .length,
      duplicates: tasks.filter((task) => task.triageDisposition === "duplicate").length,
      notNeeded: tasks.filter((task) => task.triageDisposition === "not_needed").length,
      lowBenefit: tasks.filter((task) => task.triageDisposition === "low_benefit").length,
      blocked: tasks.filter((task) => task.triageDisposition === "blocked").length,
      pending: tasks.filter((task) => task.triageDisposition === "pending").length,
    },
    tasks,
    decisions: listTriageDecisionGroups(projectId),
  });
});

intakeRouter.post(
  "/:projectId/triage/decisions/:decisionId/answer",
  jsonValidator(triageDecisionAnswerSchema),
  (c) => {
    const projectId = c.req.param("projectId");
    const decisionId = c.req.param("decisionId");
    const decision = listTriageDecisionGroups(projectId).find((item) => item.id === decisionId);
    if (!decision || decision.status !== "open") {
      return c.json({ error: "Open decision not found", code: "not_found" }, 404);
    }
    if (!hasProjectRole(c, projectId, decision.requiredRole)) {
      return c.json(
        { error: `${decision.requiredRole} project access required`, code: "forbidden" },
        403,
      );
    }
    const participant = getParticipantAuth(c).session?.participant;
    try {
      const answered = answerTriageDecision({
        projectId,
        decisionId,
        choiceId: c.req.valid("json").choiceId,
        actor: {
          kind: participant ? "participant" : "system",
          id: participant?.id ?? null,
          displayNameSnapshot: participant?.displayName ?? "Local operator",
        },
      });
      if (!answered) {
        return c.json({ error: "Open decision not found", code: "not_found" }, 404);
      }
      broadcast({ type: "agent:wake", payload: { id: decision.affectedTaskIds[0] } });
      return c.json(answered);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : "Invalid decision" }, 400);
    }
  },
);

intakeRouter.put(
  "/:projectId/memberships/:participantId",
  jsonValidator(setProjectMembershipSchema),
  (c) => {
    const projectId = c.req.param("projectId");
    const participantId = c.req.param("participantId");
    if (!hasProjectRole(c, projectId, "project_admin")) {
      return c.json({ error: "Project administrator access required", code: "forbidden" }, 403);
    }
    if (!findProjectById(projectId) || !findParticipantById(participantId)?.active) {
      return c.json({ error: "Project or active participant not found", code: "not_found" }, 404);
    }
    const current = listProjectMemberships(projectId);
    const body = c.req.valid("json");
    const currentMembership = current.find((item) => item.participantId === participantId);
    const activeAdminCount = current.filter(
      (item) => item.role === "project_admin" && findParticipantById(item.participantId)?.active,
    ).length;
    if (
      currentMembership?.role === "project_admin" &&
      body.role !== "project_admin" &&
      activeAdminCount <= 1
    ) {
      return c.json(
        { error: "A project must retain one administrator", code: "last_project_admin" },
        409,
      );
    }
    return c.json(setProjectMembership({ projectId, participantId, role: body.role }));
  },
);
