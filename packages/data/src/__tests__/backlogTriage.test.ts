import { beforeEach, describe, expect, it, vi } from "vitest";
import { projects, tasks, type TriageReadinessContract } from "@aif/shared";
import { createTestDb } from "@aif/shared/server";

const testDb = { current: createTestDb() };
vi.mock("@aif/shared/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aif/shared/server")>();
  return { ...actual, getDb: () => testDb.current };
});

const {
  answerTriageDecision,
  applyBacklogTriage,
  buildBacklogTriageSnapshot,
  createParkedIntake,
  findTaskById,
  listProjectIdsNeedingBacklogTriage,
  listTriageDecisionGroups,
  toTaskResponse,
  updateTask,
} = await import("../index.js");

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  testDb.current = createTestDb();
  testDb.current
    .insert(projects)
    .values({
      id: PROJECT_ID,
      name: "Kerry IQ",
      rootPath: "/tmp/kerry",
      parallelEnabled: true,
      autoQueueMode: true,
    })
    .run();
});

function intake(sourceId: string, title: string, description: string) {
  return createParkedIntake({
    envelope: {
      projectId: PROJECT_ID,
      sourceType: "request",
      sourceId,
      title,
      selectedContextSummary: description,
    },
    sourceNamespace: "codex",
    accountScope: "participant:one",
    submissionPrincipal: { kind: "participant", id: "one" },
    actor: { kind: "participant", id: "one", displayNameSnapshot: "One" },
  }).taskId;
}

function readiness(outcome: string): TriageReadinessContract {
  return {
    outcome,
    scope: "Change the focused flow only.",
    constraints: ["Keep authentication enabled."],
    securityBoundaries: ["Do not expose project data."],
    acceptanceProof: ["The focused API journey passes."],
    dependencyTaskIds: [],
    predictedFileScope: ["packages/api/src/routes/example.ts"],
    priorityRationale: "User-visible defect.",
    productionVerifierProfile: "repository-default",
  };
}

describe("holistic backlog triage", () => {
  it("includes an ordinary legacy backlog card without intake provenance", () => {
    testDb.current
      .insert(tasks)
      .values({
        id: "legacy-task",
        projectId: PROJECT_ID,
        title: "Existing backlog card",
        description: "Created before canonical intake existed.",
        status: "backlog",
        paused: true,
      })
      .run();

    expect(buildBacklogTriageSnapshot(PROJECT_ID).targetTaskIds).toContain("legacy-task");
    expect(listProjectIdsNeedingBacklogTriage()).toEqual([PROJECT_ID]);
  });

  it("applies one whole-backlog result, unparks only Ready, and groups ambiguity", () => {
    const readyId = intake("ready", "Fix export", "Export fails for signed-in users.");
    const duplicateId = intake("duplicate", "Repair export", "Same export failure.");
    const vagueId = intake("vague", "Make it better", "Improve the experience.");
    const snapshot = buildBacklogTriageSnapshot(PROJECT_ID);
    const decisionId = "22222222-2222-4222-8222-222222222222";

    expect(listProjectIdsNeedingBacklogTriage()).toEqual([PROJECT_ID]);
    expect(
      applyBacklogTriage({
        snapshot,
        reconciliationRunId: "33333333-3333-4333-8333-333333333333",
        recommendations: [
          {
            taskId: readyId,
            disposition: "ready",
            reason: "The outcome and proof are complete.",
            confidence: 0.94,
            evidenceTaskIds: [readyId],
            canonicalTaskId: null,
            readinessContract: readiness("Export succeeds for signed-in users."),
          },
          {
            taskId: duplicateId,
            disposition: "duplicate",
            reason: "It requests the same export repair.",
            confidence: 0.9,
            evidenceTaskIds: [readyId, duplicateId],
            canonicalTaskId: readyId,
            readinessContract: null,
          },
          {
            taskId: vagueId,
            disposition: "needs_information",
            reason: "The intended behavior is not defined.",
            confidence: 0.99,
            evidenceTaskIds: [vagueId],
            canonicalTaskId: null,
            readinessContract: null,
          },
        ],
        decisions: [
          {
            id: decisionId,
            question: "Which experience should improve?",
            whyItMatters: "The answer changes product scope.",
            recommendedChoiceId: null,
            evidenceTaskIds: [vagueId],
            affectedTaskIds: [vagueId],
            choices: [
              { id: "search", label: "Search", description: "Improve search." },
              { id: "export", label: "Export", description: "Improve export." },
            ],
            requiredRole: "product",
          },
        ],
      }),
    ).toBe(true);

    expect(toTaskResponse(findTaskById(readyId)!)).toMatchObject({
      paused: false,
      triageDisposition: "ready",
      readinessContract: { outcome: "Export succeeds for signed-in users." },
    });
    expect(toTaskResponse(findTaskById(duplicateId)!)).toMatchObject({
      paused: true,
      triageDisposition: "duplicate",
      canonicalTaskId: readyId,
    });
    expect(toTaskResponse(findTaskById(vagueId)!)).toMatchObject({
      paused: true,
      triageDisposition: "needs_information",
      decisionGroupId: decisionId,
    });
    expect(listTriageDecisionGroups(PROJECT_ID)).toHaveLength(1);

    const answered = answerTriageDecision({
      projectId: PROJECT_ID,
      decisionId,
      choiceId: "search",
      actor: { kind: "participant", id: "one", displayNameSnapshot: "One" },
    });
    expect(answered).toMatchObject({ status: "answered", answerChoiceId: "search" });
    expect(
      answerTriageDecision({
        projectId: PROJECT_ID,
        decisionId,
        choiceId: "export",
        actor: { kind: "participant", id: "two", displayNameSnapshot: "Two" },
      }),
    ).toBeNull();
    expect(findTaskById(vagueId)).toMatchObject({
      paused: true,
      triageDisposition: "pending",
      triageEvidenceJson: "[]",
      canonicalTaskId: null,
      dependencyTaskIdsJson: "[]",
      predictedFileScopeJson: "[]",
      reconciliationRunId: null,
    });
  });

  it("discards a result when a material card edit changed the holistic snapshot", () => {
    const taskId = intake("stale", "Old title", "Original request.");
    const snapshot = buildBacklogTriageSnapshot(PROJECT_ID);
    updateTask(taskId, { title: "New title" });

    expect(
      applyBacklogTriage({
        snapshot,
        reconciliationRunId: "44444444-4444-4444-8444-444444444444",
        recommendations: [
          {
            taskId,
            disposition: "ready",
            reason: "Stale result.",
            confidence: 1,
            evidenceTaskIds: [taskId],
            canonicalTaskId: null,
            readinessContract: readiness("Old outcome"),
          },
        ],
        decisions: [],
      }),
    ).toBe(false);
    expect(findTaskById(taskId)).toMatchObject({
      title: "New title",
      paused: true,
      triageDisposition: "pending",
      triageInputRevision: 1,
    });
  });

  it("parks evidence-based cleanup and admits work only after dependencies are Verified", () => {
    testDb.current
      .insert(tasks)
      .values({
        id: "verified-dependency",
        projectId: PROJECT_ID,
        title: "Required platform work",
        description: "Already live and verified.",
        status: "verified",
      })
      .run();
    const dependentId = intake("dependent", "Use platform work", "Depends on verified work.");
    const notNeededId = intake("obsolete", "Build old flow", "The flow was retired.");
    const lowBenefitId = intake("low-benefit", "Cosmetic churn", "Conflicts with approved goals.");
    const dependentContract = readiness("Use the verified platform capability.");
    dependentContract.dependencyTaskIds = ["verified-dependency"];

    expect(
      applyBacklogTriage({
        snapshot: buildBacklogTriageSnapshot(PROJECT_ID),
        reconciliationRunId: "66666666-6666-4666-8666-666666666666",
        recommendations: [
          {
            taskId: dependentId,
            disposition: "ready",
            reason: "Its dependency is Verified.",
            confidence: 0.95,
            evidenceTaskIds: [dependentId, "verified-dependency"],
            canonicalTaskId: null,
            readinessContract: dependentContract,
          },
          {
            taskId: notNeededId,
            disposition: "not_needed",
            reason: "The requested flow is obsolete.",
            confidence: 0.9,
            evidenceTaskIds: [notNeededId],
            canonicalTaskId: null,
            readinessContract: null,
          },
          {
            taskId: lowBenefitId,
            disposition: "low_benefit",
            reason: "Evidence shows it conflicts with the approved goal.",
            confidence: 0.85,
            evidenceTaskIds: [lowBenefitId],
            canonicalTaskId: null,
            readinessContract: null,
          },
        ],
        decisions: [],
      }),
    ).toBe(true);
    expect(findTaskById(dependentId)).toMatchObject({ paused: false, triageDisposition: "ready" });
    expect(findTaskById(notNeededId)).toMatchObject({
      paused: true,
      triageDisposition: "not_needed",
    });
    expect(findTaskById(lowBenefitId)).toMatchObject({
      paused: true,
      triageDisposition: "low_benefit",
    });
  });

  it("rejects self-dependencies without changing the parked card", () => {
    const taskId = intake("self-dependency", "Circular work", "Depends on itself.");
    const snapshot = buildBacklogTriageSnapshot(PROJECT_ID);
    const contract = readiness("Impossible dependency");
    contract.dependencyTaskIds = [taskId];

    expect(() =>
      applyBacklogTriage({
        snapshot,
        reconciliationRunId: "55555555-5555-4555-8555-555555555555",
        recommendations: [
          {
            taskId,
            disposition: "ready",
            reason: "Invalid result.",
            confidence: 1,
            evidenceTaskIds: [taskId],
            canonicalTaskId: null,
            readinessContract: contract,
          },
        ],
        decisions: [],
      }),
    ).toThrow("cannot depend on itself");
    expect(findTaskById(taskId)).toMatchObject({ paused: true, triageDisposition: "pending" });
  });
});
