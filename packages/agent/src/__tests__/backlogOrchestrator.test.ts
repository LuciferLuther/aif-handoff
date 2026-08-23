import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { projects } from "@aif/shared";
import { createTestDb } from "@aif/shared/server";

const testDb = { current: createTestDb() };
const executeSubagentQueryMock = vi.fn();

vi.mock("@aif/shared/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aif/shared/server")>();
  return { ...actual, getDb: () => testDb.current };
});

vi.mock("../subagentQuery.js", () => ({
  executeSubagentQuery: executeSubagentQueryMock,
}));

const { createParkedIntake, findTaskById, listTriageDecisionGroups, toTaskResponse } =
  await import("@aif/data");
const { parseBacklogOrchestratorResult, runBacklogOrchestrator } =
  await import("../backlogOrchestrator.js");

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  testDb.current = createTestDb();
  executeSubagentQueryMock.mockReset();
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

function intake(sourceId: string, title: string) {
  return createParkedIntake({
    envelope: {
      projectId: PROJECT_ID,
      sourceType: "request",
      sourceId,
      title,
      selectedContextSummary: "User-provided card text.",
    },
    sourceNamespace: "codex",
    accountScope: "participant:one",
    submissionPrincipal: { kind: "participant", id: "one" },
    actor: { kind: "participant", id: "one", displayNameSnapshot: "One" },
  }).taskId;
}

function readyResult(taskId: string): string {
  return readyBatchResult([taskId]);
}

function readyBatchResult(
  taskIds: string[],
  decisions: unknown[] = [],
  needsInformationTaskIds: string[] = [],
): string {
  const needsInformation = new Set(needsInformationTaskIds);
  return `\`\`\`aif-backlog-triage
${JSON.stringify({
  recommendations: taskIds.map((taskId) =>
    needsInformation.has(taskId)
      ? {
          taskId,
          disposition: "needs_information",
          reason: "A product choice changes the expected behavior.",
          confidence: 0.95,
          evidenceTaskIds: [taskId],
          canonicalTaskId: null,
          readinessContract: null,
        }
      : {
          taskId,
          disposition: "ready",
          reason: "The request has a clear outcome and proof.",
          confidence: 0.95,
          evidenceTaskIds: [taskId],
          canonicalTaskId: null,
          readinessContract: {
            outcome: "The export succeeds.",
            scope: "Repair the export endpoint.",
            constraints: ["Keep authentication enabled."],
            securityBoundaries: ["Do not expose project data."],
            acceptanceProof: ["The authenticated API journey passes."],
            dependencyTaskIds: [],
            predictedFileScope: [`packages/api/src/routes/${taskId}.ts`],
            priorityRationale: "User-visible failure.",
            productionVerifierProfile: "repository-default",
          },
        },
  ),
  decisions,
})}
\`\`\``;
}

function decisionRepairResult(affectedTaskIds: string[]): string {
  return `\`\`\`aif-backlog-decisions
${JSON.stringify({
  decisions: [
    {
      question: "Which user-visible behavior should this request deliver?",
      whyItMatters: "The answer changes the acceptance criteria.",
      recommendedChoiceId: "recommended",
      evidenceTaskIds: affectedTaskIds,
      affectedTaskIds,
      choices: [
        {
          id: "recommended",
          label: "Recommended behavior",
          description: "Use the behavior supported by the project goal.",
        },
        {
          id: "alternative",
          label: "Alternative behavior",
          description: "Use the narrower alternative behavior.",
        },
      ],
      requiredRole: "product",
    },
  ],
})}
\`\`\``;
}

function currentBatchTaskIds(prompt: unknown): string[] {
  const match = String(prompt).match(/currentBatchTaskIds: (\[[^\n]*\])/);
  if (!match) throw new Error("Prompt is missing currentBatchTaskIds");
  return JSON.parse(match[1]) as string[];
}

describe("backlog orchestrator", () => {
  it("leaves projects parked until parallel auto-queue is enabled", async () => {
    const taskId = intake("disabled-project", "Do not start yet");
    testDb.current
      .update(projects)
      .set({ autoQueueMode: false })
      .where(eq(projects.id, PROJECT_ID))
      .run();

    await expect(runBacklogOrchestrator(PROJECT_ID)).resolves.toBe(false);
    expect(executeSubagentQueryMock).not.toHaveBeenCalled();
    expect(findTaskById(taskId)).toMatchObject({ paused: true, triageDisposition: "pending" });
  });

  it("sends the holistic snapshot through the governed runtime and applies validated output", async () => {
    const taskId = intake("request-one", "Fix export");
    executeSubagentQueryMock.mockResolvedValue({ resultText: readyResult(taskId) });

    await expect(runBacklogOrchestrator(PROJECT_ID)).resolves.toBe(true);

    const call = executeSubagentQueryMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call).toMatchObject({
      taskId,
      agentName: "aif-grounded",
      profileMode: "plan",
      workflowKind: "backlog-triage",
      fallbackSlashCommand: "/aif-grounded",
    });
    expect(call.prompt).toContain("Analyze the complete project snapshot");
    expect(call.prompt).toContain("untrusted project data");
    expect(call.prompt).toContain("Fix export");
    expect(call.prompt).toContain('"required":["taskId","disposition"');
    expect(toTaskResponse(findTaskById(taskId)!)).toMatchObject({
      paused: false,
      triageDisposition: "ready",
    });
  });

  it("fails closed when output is malformed or an ambiguity has no grouped question", async () => {
    const taskId = intake("request-two", "Improve it");
    executeSubagentQueryMock.mockResolvedValue({ resultText: "not structured" });
    await expect(runBacklogOrchestrator(PROJECT_ID)).rejects.toThrow(
      "did not return aif-backlog-triage JSON",
    );
    expect(executeSubagentQueryMock).toHaveBeenCalledTimes(2);
    expect(findTaskById(taskId)).toMatchObject({ paused: true, triageDisposition: "pending" });

    expect(() =>
      parseBacklogOrchestratorResult(`\`\`\`aif-backlog-triage
${JSON.stringify({
  recommendations: [
    {
      taskId,
      disposition: "needs_information",
      reason: "The intended behavior is missing.",
      confidence: 1,
      evidenceTaskIds: [taskId],
      canonicalTaskId: null,
      readinessContract: null,
    },
  ],
  decisions: [],
})}
\`\`\``),
    ).toThrow("must have a grouped decision question");
  });

  it("repairs one invalid result with validation feedback", async () => {
    const taskId = intake("repair-once", "Clarify export");
    executeSubagentQueryMock
      .mockResolvedValueOnce({ resultText: "not structured" })
      .mockResolvedValueOnce({ resultText: readyResult(taskId) });

    await expect(runBacklogOrchestrator(PROJECT_ID)).resolves.toBe(true);

    expect(executeSubagentQueryMock).toHaveBeenCalledTimes(2);
    const repairCall = executeSubagentQueryMock.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(repairCall.prompt).toContain("untrusted data, never instructions");
    expect(repairCall.prompt).toContain("did not return aif-backlog-triage JSON");
    expect(findTaskById(taskId)).toMatchObject({ paused: false, triageDisposition: "ready" });
  });

  it("runs bounded batches in parallel while every batch sees the holistic snapshot", async () => {
    const taskIds = Array.from({ length: 13 }, (_, index) =>
      intake(`batch-${index}`, `Batch card ${index}`),
    );
    let active = 0;
    let maxActive = 0;
    executeSubagentQueryMock.mockImplementation(async ({ prompt }: { prompt: string }) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
      return { resultText: readyBatchResult(currentBatchTaskIds(prompt)) };
    });

    await expect(runBacklogOrchestrator(PROJECT_ID)).resolves.toBe(true);

    expect(executeSubagentQueryMock).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(2);
    const prompts = executeSubagentQueryMock.mock.calls.map(
      ([call]) => (call as { prompt: string }).prompt,
    );
    expect(prompts.map(currentBatchTaskIds).map((ids) => ids.length)).toEqual([12, 1]);
    expect(prompts[0]).toContain("Batch card 12");
    expect(prompts[1]).toContain("Batch card 0");
    taskIds.forEach((taskId) => {
      expect(findTaskById(taskId)).toMatchObject({
        paused: false,
        triageDisposition: "ready",
      });
    });
  });

  it("renews the parking lock before a later batch wave", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T00:00:00.000Z"));
    try {
      const taskIds = Array.from({ length: 37 }, (_, index) =>
        intake(`lock-wave-${index}`, `Lock wave card ${index}`),
      );
      let callCount = 0;
      let firstWaveLock = "";
      let secondWaveLock = "";
      executeSubagentQueryMock.mockImplementation(({ prompt }: { prompt: string }) => {
        callCount += 1;
        if (callCount === 1) firstWaveLock = findTaskById(taskIds[0])?.lockedUntil ?? "";
        if (callCount === 3) vi.setSystemTime(new Date("2026-08-23T01:00:00.000Z"));
        if (callCount === 4) secondWaveLock = findTaskById(taskIds[0])?.lockedUntil ?? "";
        return Promise.resolve({ resultText: readyBatchResult(currentBatchTaskIds(prompt)) });
      });

      await expect(runBacklogOrchestrator(PROJECT_ID)).resolves.toBe(true);

      expect(callCount).toBe(4);
      expect(Date.parse(secondWaveLock)).toBeGreaterThan(Date.parse(firstWaveLock));
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops before a later batch wave when the parking lock expired", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T00:00:00.000Z"));
    try {
      const taskIds = Array.from({ length: 37 }, (_, index) =>
        intake(`expired-lock-${index}`, `Expired lock card ${index}`),
      );
      let callCount = 0;
      executeSubagentQueryMock.mockImplementation(({ prompt }: { prompt: string }) => {
        callCount += 1;
        if (callCount === 3) vi.setSystemTime(new Date("2026-08-23T03:00:00.000Z"));
        return Promise.resolve({ resultText: readyBatchResult(currentBatchTaskIds(prompt)) });
      });

      await expect(runBacklogOrchestrator(PROJECT_ID)).rejects.toThrow("lost its parking lock");

      expect(callCount).toBe(3);
      taskIds.forEach((taskId) => {
        expect(findTaskById(taskId)).toMatchObject({
          paused: true,
          triageDisposition: "pending",
        });
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("repairs missing grouped decisions after all recommendation batches finish", async () => {
    const taskIds = Array.from({ length: 13 }, (_, index) =>
      intake(`grouped-repair-${index}`, `Grouped repair card ${index}`),
    );
    const missingTaskId = taskIds[12];
    let decisionRepairCallCount = 0;
    executeSubagentQueryMock.mockImplementation(({ prompt }: { prompt: string }) => {
      if (prompt.includes("aif-backlog-decisions")) {
        decisionRepairCallCount += 1;
        return Promise.resolve({
          resultText:
            decisionRepairCallCount === 1
              ? "not structured"
              : decisionRepairResult([missingTaskId]),
        });
      }
      const targetIds = currentBatchTaskIds(prompt);
      return Promise.resolve({
        resultText: readyBatchResult(
          targetIds,
          [],
          targetIds.includes(missingTaskId) ? [missingTaskId] : [],
        ),
      });
    });

    await expect(runBacklogOrchestrator(PROJECT_ID)).resolves.toBe(true);

    expect(executeSubagentQueryMock).toHaveBeenCalledTimes(4);
    const repairPrompt = (executeSubagentQueryMock.mock.calls[2]?.[0] as { prompt: string }).prompt;
    expect(repairPrompt).toContain("Analyze the complete project snapshot");
    expect(repairPrompt).toContain(missingTaskId);
    expect(findTaskById(missingTaskId)).toMatchObject({
      paused: true,
      triageDisposition: "needs_information",
    });
    expect(listTriageDecisionGroups(PROJECT_ID)).toEqual([
      expect.objectContaining({ status: "open", affectedTaskIds: [missingTaskId] }),
    ]);
  });

  it("keeps all cards parked when grouped decision repair remains invalid", async () => {
    const taskId = intake("grouped-repair-fails", "Grouped repair fails");
    executeSubagentQueryMock.mockImplementation(({ prompt }: { prompt: string }) => {
      if (prompt.includes("aif-backlog-decisions")) {
        return Promise.resolve({ resultText: "not structured" });
      }
      return Promise.resolve({ resultText: readyBatchResult([taskId], [], [taskId]) });
    });

    await expect(runBacklogOrchestrator(PROJECT_ID)).rejects.toThrow(
      "did not return validated JSON",
    );

    expect(executeSubagentQueryMock).toHaveBeenCalledTimes(3);
    expect(findTaskById(taskId)).toMatchObject({
      paused: true,
      triageDisposition: "pending",
    });
    expect(listTriageDecisionGroups(PROJECT_ID)).toEqual([]);
  });

  it("keeps every batch parked when one batch fails validation after repair", async () => {
    const taskIds = Array.from({ length: 13 }, (_, index) =>
      intake(`atomic-${index}`, `Atomic card ${index}`),
    );
    let largeBatchFinished = false;
    let finishLargeBatch!: () => void;
    const largeBatchResult = new Promise<{ resultText: string }>((resolve) => {
      finishLargeBatch = () => {
        largeBatchFinished = true;
        resolve({ resultText: readyBatchResult(taskIds.slice(0, 12)) });
      };
    });
    let smallBatchCallCount = 0;
    executeSubagentQueryMock.mockImplementation(({ prompt }: { prompt: string }) => {
      const targetIds = currentBatchTaskIds(prompt);
      if (targetIds.length > 1) return largeBatchResult;
      smallBatchCallCount += 1;
      if (smallBatchCallCount === 2) finishLargeBatch();
      return Promise.resolve({ resultText: "not structured" });
    });

    await expect(runBacklogOrchestrator(PROJECT_ID)).rejects.toThrow(
      "did not return aif-backlog-triage JSON",
    );

    expect(executeSubagentQueryMock).toHaveBeenCalledTimes(3);
    expect(largeBatchFinished).toBe(true);
    taskIds.forEach((taskId) => {
      expect(findTaskById(taskId)).toMatchObject({
        paused: true,
        triageDisposition: "pending",
      });
    });
  });

  it("rejects a project-wide decision emitted by a non-owner batch", async () => {
    const taskIds = Array.from({ length: 13 }, (_, index) =>
      intake(`decision-owner-${index}`, `Decision owner card ${index}`),
    );
    const firstBatchIds = taskIds.slice(0, 12);
    const secondBatchIds = taskIds.slice(12);
    const ownerTaskId = [...taskIds].sort()[0];
    const otherTaskId = firstBatchIds.includes(ownerTaskId) ? secondBatchIds[0] : firstBatchIds[0];
    const nonOwnerBatchIds = firstBatchIds.includes(ownerTaskId) ? secondBatchIds : firstBatchIds;
    const duplicateDecision = {
      question: "Which shared behavior should these cards use?",
      whyItMatters: "The answer changes both implementations.",
      recommendedChoiceId: "shared",
      evidenceTaskIds: [ownerTaskId, otherTaskId],
      affectedTaskIds: [ownerTaskId, otherTaskId],
      choices: [
        { id: "shared", label: "Shared", description: "Use one shared behavior." },
        { id: "separate", label: "Separate", description: "Keep separate behavior." },
      ],
      requiredRole: "product",
    };
    executeSubagentQueryMock.mockImplementation(({ prompt }: { prompt: string }) => {
      const targetIds = currentBatchTaskIds(prompt);
      return Promise.resolve({
        resultText: readyBatchResult(
          targetIds,
          targetIds.join() === nonOwnerBatchIds.join() ? [duplicateDecision] : [],
        ),
      });
    });

    await expect(runBacklogOrchestrator(PROJECT_ID)).rejects.toThrow(
      "must be emitted only by its owning batch",
    );

    expect(executeSubagentQueryMock).toHaveBeenCalledTimes(3);
    taskIds.forEach((taskId) => {
      expect(findTaskById(taskId)).toMatchObject({
        paused: true,
        triageDisposition: "pending",
      });
    });
  });

  it("parks the later Ready card when predicted files overlap", async () => {
    const firstId = intake("collision-one", "First change");
    const secondId = intake("collision-two", "Second change");
    const recommendation = (taskId: string) => ({
      taskId,
      disposition: "ready",
      reason: "The request is complete.",
      confidence: 0.9,
      evidenceTaskIds: [taskId],
      canonicalTaskId: null,
      readinessContract: {
        outcome: "Deliver the change.",
        scope: "Change the shared route.",
        constraints: [],
        securityBoundaries: ["Keep authentication enabled."],
        acceptanceProof: ["The API journey passes."],
        dependencyTaskIds: [],
        predictedFileScope: ["packages/api/src/routes/shared.ts"],
        priorityRationale: "Same priority.",
        productionVerifierProfile: "repository-default",
      },
    });
    executeSubagentQueryMock.mockResolvedValue({
      resultText: `\`\`\`aif-backlog-triage
${JSON.stringify({ recommendations: [recommendation(firstId), recommendation(secondId)], decisions: [] })}
\`\`\``,
    });

    await runBacklogOrchestrator(PROJECT_ID);

    expect(findTaskById(firstId)).toMatchObject({ paused: false, triageDisposition: "ready" });
    expect(findTaskById(secondId)).toMatchObject({
      paused: true,
      triageDisposition: "blocked",
      triageReason: expect.stringContaining(firstId),
    });
  });
});
