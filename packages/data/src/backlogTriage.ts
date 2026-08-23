import { createHash } from "node:crypto";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import {
  auditEvents,
  projects,
  taskIntakeSources,
  tasks,
  triageDecisionGroups,
  type AuditActor,
  type IntakeSourceType,
  type TaskStatus,
  type TriageDecisionChoice,
  type TriageDecisionGroup,
  type TriageDisposition,
  type TriageReadinessContract,
} from "@aif/shared";
import { getDb } from "@aif/shared/server";
import { createAuditEventValues } from "./audit.js";

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export interface BacklogTriageSnapshotTask {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  position: number;
  paused: boolean;
  triageInputRevision: number;
  predictedFileScope: string[];
  sourceType: IntakeSourceType | null;
  sourceUrl: string | null;
}

export interface BacklogTriageSnapshot {
  projectId: string;
  fingerprint: string;
  tasks: BacklogTriageSnapshotTask[];
  targetTaskIds: string[];
}

export interface BacklogTriageRecommendation {
  taskId: string;
  disposition: Exclude<TriageDisposition, "pending">;
  reason: string;
  confidence: number;
  evidenceTaskIds: string[];
  canonicalTaskId: string | null;
  readinessContract: TriageReadinessContract | null;
}

export interface BacklogTriageDecisionInput {
  id: string;
  question: string;
  whyItMatters: string;
  recommendedChoiceId: string | null;
  evidenceTaskIds: string[];
  affectedTaskIds: string[];
  choices: TriageDecisionChoice[];
  requiredRole: "product" | "engineer" | "project_admin";
}

export interface ApplyBacklogTriageInput {
  snapshot: BacklogTriageSnapshot;
  reconciliationRunId: string;
  recommendations: BacklogTriageRecommendation[];
  decisions: BacklogTriageDecisionInput[];
}

function fingerprintTasks(tasksToHash: BacklogTriageSnapshotTask[]): string {
  const material = tasksToHash.map((task) => ({
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    position: task.position,
    paused: task.paused,
    triageInputRevision: task.triageInputRevision,
    predictedFileScope: task.predictedFileScope,
    sourceType: task.sourceType,
    sourceUrl: task.sourceUrl,
  }));
  return createHash("sha256").update(JSON.stringify(material)).digest("hex");
}

export function buildBacklogTriageSnapshot(projectId: string): BacklogTriageSnapshot {
  const db = getDb();
  const rows = db
    .select({
      id: tasks.id,
      title: tasks.title,
      description: tasks.description,
      status: tasks.status,
      priority: tasks.priority,
      position: tasks.position,
      paused: tasks.paused,
      triageInputRevision: tasks.triageInputRevision,
      predictedFileScopeJson: tasks.predictedFileScopeJson,
      sourceType: taskIntakeSources.sourceType,
      sourceUrl: taskIntakeSources.sourceUrl,
    })
    .from(tasks)
    .leftJoin(taskIntakeSources, eq(taskIntakeSources.taskId, tasks.id))
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.status), asc(tasks.position), asc(tasks.id))
    .all();
  const snapshotTasks = rows.map(({ predictedFileScopeJson, ...row }) => ({
    ...row,
    predictedFileScope: parseStringArray(predictedFileScopeJson),
  }));
  return {
    projectId,
    fingerprint: fingerprintTasks(snapshotTasks),
    tasks: snapshotTasks,
    targetTaskIds: snapshotTasks.filter((task) => task.status === "backlog").map((task) => task.id),
  };
}

export function listProjectIdsNeedingBacklogTriage(now = new Date()): string[] {
  const cutoff = new Date(now.getTime() - SIX_HOURS_MS).toISOString();
  const rows = getDb()
    .selectDistinct({ projectId: tasks.projectId })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(tasks.status, "backlog"),
        eq(tasks.paused, true),
        eq(projects.parallelEnabled, true),
        eq(projects.autoQueueMode, true),
        // A null triage timestamp is pending; a stale one receives the periodic full pass.
        // Drizzle's OR is avoided here by treating every pending row as null in the caller query.
        lte(tasks.triagedAt, cutoff),
      ),
    )
    .all();
  const pending = getDb()
    .selectDistinct({ projectId: tasks.projectId })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(tasks.status, "backlog"),
        eq(tasks.triageDisposition, "pending"),
        eq(projects.parallelEnabled, true),
        eq(projects.autoQueueMode, true),
      ),
    )
    .all();
  return [...new Set([...pending, ...rows].map((row) => row.projectId))];
}

function parseStringArray(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function toDecisionGroup(row: typeof triageDecisionGroups.$inferSelect): TriageDecisionGroup {
  let choices: TriageDecisionChoice[] = [];
  try {
    const value: unknown = JSON.parse(row.choicesJson);
    if (Array.isArray(value)) choices = value as TriageDecisionChoice[];
  } catch {
    choices = [];
  }
  return {
    id: row.id,
    projectId: row.projectId,
    question: row.question,
    whyItMatters: row.whyItMatters,
    recommendedChoiceId: row.recommendedChoiceId,
    evidenceTaskIds: parseStringArray(row.evidenceTaskIdsJson),
    affectedTaskIds: parseStringArray(row.affectedTaskIdsJson),
    choices,
    requiredRole: row.requiredRole,
    status: row.status,
    answerChoiceId: row.answerChoiceId,
    answeredBy: row.answeredBy,
    answeredAt: row.answeredAt,
    reconciliationRunId: row.reconciliationRunId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listTriageDecisionGroups(projectId: string): TriageDecisionGroup[] {
  return getDb()
    .select()
    .from(triageDecisionGroups)
    .where(eq(triageDecisionGroups.projectId, projectId))
    .orderBy(asc(triageDecisionGroups.createdAt))
    .all()
    .map(toDecisionGroup);
}

function assertNoDependencyCycle(recommendations: BacklogTriageRecommendation[]): void {
  const graph = new Map(
    recommendations.map((item) => [item.taskId, item.readinessContract?.dependencyTaskIds ?? []]),
  );
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (taskId: string): void => {
    if (visiting.has(taskId)) throw new Error("Triage dependencies cannot contain a cycle");
    if (visited.has(taskId)) return;
    visiting.add(taskId);
    for (const dependencyId of graph.get(taskId) ?? []) {
      if (dependencyId === taskId) throw new Error("A task cannot depend on itself");
      if (graph.has(dependencyId)) visit(dependencyId);
    }
    visiting.delete(taskId);
    visited.add(taskId);
  };
  for (const taskId of graph.keys()) visit(taskId);
}

export function applyBacklogTriage(input: ApplyBacklogTriageInput): boolean {
  const db = getDb();
  return db.transaction((tx) => {
    // Re-read after the write transaction starts so a concurrent task edit cannot
    // slip between the fingerprint check and the triage writes.
    const current = buildBacklogTriageSnapshot(input.snapshot.projectId);
    if (current.fingerprint !== input.snapshot.fingerprint) return false;
    if (
      input.recommendations.length !== current.targetTaskIds.length ||
      new Set(input.recommendations.map((item) => item.taskId)).size !==
        current.targetTaskIds.length ||
      input.recommendations.some((item) => !current.targetTaskIds.includes(item.taskId))
    ) {
      throw new Error("Triage result must cover every parked intake task exactly once");
    }

    const snapshotIds = new Set(current.tasks.map((task) => task.id));
    const snapshotStatus = new Map(current.tasks.map((task) => [task.id, task.status]));
    assertNoDependencyCycle(input.recommendations);
    const decisionByTaskId = new Map<string, string>();
    for (const decision of input.decisions) {
      if (decision.affectedTaskIds.some((taskId) => !current.targetTaskIds.includes(taskId))) {
        throw new Error("Triage decision references a task outside the current backlog snapshot");
      }
      for (const taskId of decision.affectedTaskIds) decisionByTaskId.set(taskId, decision.id);
    }
    for (const recommendation of input.recommendations) {
      if (
        recommendation.evidenceTaskIds.some((taskId) => !snapshotIds.has(taskId)) ||
        recommendation.readinessContract?.dependencyTaskIds.some(
          (taskId) => !snapshotIds.has(taskId),
        )
      ) {
        throw new Error("Triage recommendation references evidence outside the project snapshot");
      }
      if (
        recommendation.disposition === "duplicate" &&
        (!recommendation.canonicalTaskId ||
          recommendation.canonicalTaskId === recommendation.taskId ||
          !snapshotIds.has(recommendation.canonicalTaskId))
      ) {
        throw new Error("Duplicate recommendation requires a different canonical project task");
      }
      if (
        recommendation.disposition === "ready" &&
        recommendation.readinessContract?.dependencyTaskIds.some(
          (taskId) => snapshotStatus.get(taskId) !== "verified",
        )
      ) {
        throw new Error("Ready recommendations require every dependency to be Verified");
      }
    }

    const now = new Date().toISOString();
    tx.update(triageDecisionGroups)
      .set({ status: "superseded", updatedAt: now })
      .where(
        and(
          eq(triageDecisionGroups.projectId, current.projectId),
          eq(triageDecisionGroups.status, "open"),
        ),
      )
      .run();
    if (input.decisions.length > 0) {
      tx.insert(triageDecisionGroups)
        .values(
          input.decisions.map((decision) => ({
            id: decision.id,
            projectId: current.projectId,
            question: decision.question,
            whyItMatters: decision.whyItMatters,
            recommendedChoiceId: decision.recommendedChoiceId,
            evidenceTaskIdsJson: JSON.stringify(decision.evidenceTaskIds),
            affectedTaskIdsJson: JSON.stringify(decision.affectedTaskIds),
            choicesJson: JSON.stringify(decision.choices),
            requiredRole: decision.requiredRole,
            reconciliationRunId: input.reconciliationRunId,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .run();
    }

    for (const recommendation of input.recommendations) {
      const readiness = recommendation.readinessContract;
      tx.update(tasks)
        .set({
          paused: recommendation.disposition !== "ready",
          triageDisposition: recommendation.disposition,
          triageReason: recommendation.reason,
          triageConfidence: recommendation.confidence,
          triageEvidenceJson: JSON.stringify(recommendation.evidenceTaskIds),
          readinessContractJson: readiness ? JSON.stringify(readiness) : null,
          canonicalTaskId: recommendation.canonicalTaskId,
          dependencyTaskIdsJson: JSON.stringify(readiness?.dependencyTaskIds ?? []),
          predictedFileScopeJson: JSON.stringify(readiness?.predictedFileScope ?? []),
          decisionGroupId: decisionByTaskId.get(recommendation.taskId) ?? null,
          reconciliationRunId: input.reconciliationRunId,
          triagedAt: now,
          updatedAt: now,
        })
        .where(eq(tasks.id, recommendation.taskId))
        .run();
      tx.insert(auditEvents)
        .values(
          createAuditEventValues({
            action: "task.backlog_triaged",
            entityType: "task",
            entityId: recommendation.taskId,
            taskId: recommendation.taskId,
            actor: {
              kind: "system",
              id: "backlog-orchestrator",
              displayNameSnapshot: "Backlog Orchestrator",
            },
            metadata: {
              disposition: recommendation.disposition,
              reconciliationRunId: input.reconciliationRunId,
              parked: recommendation.disposition !== "ready",
            },
            createdAt: now,
          }),
        )
        .run();
    }
    return true;
  });
}

export function answerTriageDecision(input: {
  projectId: string;
  decisionId: string;
  choiceId: string;
  actor: AuditActor;
}): TriageDecisionGroup | null {
  const db = getDb();
  const answered = db.transaction((tx) => {
    const row = tx
      .select()
      .from(triageDecisionGroups)
      .where(
        and(
          eq(triageDecisionGroups.id, input.decisionId),
          eq(triageDecisionGroups.projectId, input.projectId),
          eq(triageDecisionGroups.status, "open"),
        ),
      )
      .get();
    if (!row) return false;
    const group = toDecisionGroup(row);
    if (!group.choices.some((choice) => choice.id === input.choiceId)) {
      throw new Error("Decision choice is not valid for this question");
    }
    const now = new Date().toISOString();
    tx.update(triageDecisionGroups)
      .set({
        status: "answered",
        answerChoiceId: input.choiceId,
        answeredBy: input.actor.id,
        answeredAt: now,
        updatedAt: now,
      })
      .where(eq(triageDecisionGroups.id, input.decisionId))
      .run();
    tx.update(tasks)
      .set({
        paused: true,
        triageDisposition: "pending",
        triageReason: null,
        triageConfidence: null,
        triageEvidenceJson: "[]",
        readinessContractJson: null,
        canonicalTaskId: null,
        dependencyTaskIdsJson: "[]",
        predictedFileScopeJson: "[]",
        decisionGroupId: null,
        reconciliationRunId: null,
        triageInputRevision: sql`${tasks.triageInputRevision} + 1`,
        triagedAt: null,
        updatedAt: now,
      })
      .where(inArray(tasks.id, group.affectedTaskIds))
      .run();
    tx.insert(auditEvents)
      .values(
        createAuditEventValues({
          action: "triage.decision_answered",
          entityType: "triage_decision_group",
          entityId: input.decisionId,
          actor: input.actor,
          metadata: { choiceId: input.choiceId, affectedTaskIds: group.affectedTaskIds },
          createdAt: now,
        }),
      )
      .run();
    return true;
  });
  if (!answered) return null;
  const row = db
    .select()
    .from(triageDecisionGroups)
    .where(eq(triageDecisionGroups.id, input.decisionId))
    .get();
  return row ? toDecisionGroup(row) : null;
}
