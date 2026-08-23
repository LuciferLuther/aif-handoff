import { and, eq, max } from "drizzle-orm";
import {
  auditEvents,
  generatePlanPath,
  getProjectConfig,
  projects,
  taskExecutorHistory,
  taskIntakeSources,
  tasks,
  type AuditActor,
  type IntakeEnvelopeInput,
  type IntakeSubmissionPrincipal,
  type TaskIntakeSource,
} from "@aif/shared";
import { getDb } from "@aif/shared/server";
import { createAuditEventValues } from "./audit.js";

class DuplicateIntakeSourceError extends Error {}

export interface CreateParkedIntakeInput {
  envelope: IntakeEnvelopeInput;
  sourceNamespace: string;
  accountScope: string;
  submissionPrincipal: IntakeSubmissionPrincipal;
  actor: AuditActor;
}

export interface CreateParkedIntakeResult {
  created: boolean;
  taskId: string;
}

function normalizeSourcePart(value: string, name: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${name} is required`);
  return normalized;
}

function buildDescription(envelope: IntakeEnvelopeInput): string {
  const sections = [
    envelope.selectedContextSummary?.trim()
      ? `Context:\n${envelope.selectedContextSummary.trim()}`
      : null,
    envelope.goal?.trim() ? `Goal:\n${envelope.goal.trim()}` : null,
    envelope.constraints?.trim() ? `Constraints:\n${envelope.constraints.trim()}` : null,
    envelope.expectedProof?.trim()
      ? `How we will prove it works:\n${envelope.expectedProof.trim()}`
      : null,
  ].filter((section): section is string => section !== null);
  return sections.join("\n\n");
}

function toIntakeSource(row: typeof taskIntakeSources.$inferSelect): TaskIntakeSource {
  let sourceAuthor: Record<string, unknown> | null = null;
  if (row.sourceAuthorJson) {
    try {
      const parsed: unknown = JSON.parse(row.sourceAuthorJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        sourceAuthor = parsed as Record<string, unknown>;
      }
    } catch {
      sourceAuthor = null;
    }
  }
  return {
    taskId: row.taskId,
    projectId: row.projectId,
    sourceType: row.sourceType,
    sourceNamespace: row.sourceNamespace,
    accountScope: row.accountScope,
    sourceId: row.sourceId,
    sourceUrl: row.sourceUrl,
    repositoryOwner: row.repositoryOwner,
    repositoryName: row.repositoryName,
    pullRequestNumber: row.pullRequestNumber,
    submissionPrincipalKind: row.submissionPrincipalKind,
    submissionPrincipalId: row.submissionPrincipalId,
    sourceAuthor,
    createdAt: row.createdAt,
  };
}

export function findTaskIntakeSource(taskId: string): TaskIntakeSource | null {
  const row = getDb()
    .select()
    .from(taskIntakeSources)
    .where(eq(taskIntakeSources.taskId, taskId))
    .get();
  return row ? toIntakeSource(row) : null;
}

export function createParkedIntake(
  input: CreateParkedIntakeInput,
): CreateParkedIntakeResult {
  const db = getDb();
  const projectId = input.envelope.projectId;
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project) throw new Error("Project not found");

  const sourceNamespace = normalizeSourcePart(input.sourceNamespace, "sourceNamespace");
  const accountScope = normalizeSourcePart(input.accountScope, "accountScope");
  const sourceId = input.envelope.sourceId?.trim() || crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const now = new Date().toISOString();
  const maxPosition = db
    .select({ value: max(tasks.position) })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.status, "backlog")))
    .get()?.value;
  const position = (maxPosition ?? 1000) + 100;
  const config = getProjectConfig(project.rootPath);
  const planPath = generatePlanPath(input.envelope.title, "full", {
    plansDir: config.paths.plans,
    defaultPlanPath: config.paths.plan,
  });
  const description = buildDescription(input.envelope);

  try {
    db.transaction((tx) => {
      tx.insert(tasks)
        .values({
          id: taskId,
          projectId,
          title: input.envelope.title.trim(),
          description,
          autoMode: true,
          executionOwner: "ai",
          ownershipRevision: 0,
          isFix: input.envelope.sourceType === "bug",
          plannerMode: "full",
          planPath,
          planDocs: true,
          planTests: true,
          skipReview: false,
          useSubagents: false,
          runPlanImprove: true,
          runPostVerify: true,
          status: "backlog",
          position,
          tags: JSON.stringify(["agent-intake", "request-to-prod"]),
          paused: true,
          lastHeartbeatAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const source = tx
        .insert(taskIntakeSources)
        .values({
          taskId,
          projectId,
          sourceType: input.envelope.sourceType,
          sourceNamespace,
          accountScope,
          sourceId,
          sourceUrl: input.envelope.sourceUrl ?? null,
          repositoryOwner: input.envelope.repositoryOwner ?? null,
          repositoryName: input.envelope.repositoryName ?? null,
          pullRequestNumber: input.envelope.pullRequestNumber ?? null,
          submissionPrincipalKind: input.submissionPrincipal.kind,
          submissionPrincipalId: input.submissionPrincipal.id,
          sourceAuthorJson: input.envelope.sourceAuthor
            ? JSON.stringify(input.envelope.sourceAuthor)
            : null,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning({ taskId: taskIntakeSources.taskId })
        .get();
      if (!source) throw new DuplicateIntakeSourceError();

      tx.insert(taskExecutorHistory)
        .values({
          id: crypto.randomUUID(),
          taskId,
          taskTitleSnapshot: input.envelope.title.trim(),
          ownershipRevision: 0,
          executionOwner: "ai",
          assigneesSnapshotJson: "[]",
          statusSnapshot: "backlog",
          actorKind: input.actor.kind,
          actorId: input.actor.id,
          actorDisplayNameSnapshot: input.actor.displayNameSnapshot,
          reason: "intake_created_parked",
          createdAt: now,
        })
        .run();
      tx.insert(auditEvents)
        .values(
          createAuditEventValues({
            action: "task.intake_created",
            entityType: "task",
            entityId: taskId,
            taskId,
            taskTitleSnapshot: input.envelope.title.trim(),
            executionOwnerSnapshot: "ai",
            assigneesSnapshot: [],
            statusSnapshot: "backlog",
            actor: input.actor,
            metadata: {
              sourceType: input.envelope.sourceType,
              sourceNamespace,
              accountScope,
              parked: true,
            },
            createdAt: now,
          }),
        )
        .run();
    });
    return { created: true, taskId };
  } catch (error) {
    if (!(error instanceof DuplicateIntakeSourceError)) throw error;
    const existing = db
      .select({ taskId: taskIntakeSources.taskId })
      .from(taskIntakeSources)
      .where(
        and(
          eq(taskIntakeSources.projectId, projectId),
          eq(taskIntakeSources.accountScope, accountScope),
          eq(taskIntakeSources.sourceNamespace, sourceNamespace),
          eq(taskIntakeSources.sourceId, sourceId),
        ),
      )
      .get();
    if (!existing) throw error;
    return { created: false, taskId: existing.taskId };
  }
}
