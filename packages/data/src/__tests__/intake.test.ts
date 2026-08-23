import { beforeEach, describe, expect, it, vi } from "vitest";
import { count, eq } from "drizzle-orm";
import { projects, taskIntakeSources, tasks } from "@aif/shared";
import { createTestDb } from "@aif/shared/server";

const testDb = { current: createTestDb() };
vi.mock("@aif/shared/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aif/shared/server")>();
  return { ...actual, getDb: () => testDb.current };
});

const { createParkedIntake, findTaskById, findTaskIntakeSource } = await import("../index.js");

beforeEach(() => {
  testDb.current = createTestDb();
  testDb.current
    .insert(projects)
    .values({ id: "11111111-1111-4111-8111-111111111111", name: "One", rootPath: "/tmp/one" })
    .run();
  testDb.current
    .insert(projects)
    .values({ id: "22222222-2222-4222-8222-222222222222", name: "Two", rootPath: "/tmp/two" })
    .run();
});

function create(projectId: string, accountScope = "participant:one") {
  return createParkedIntake({
    envelope: {
      projectId,
      sourceType: "bug",
      sourceId: "codex-thread-1",
      title: "Fix the export",
      selectedContextSummary: "The agreed bug handoff.",
      goal: "Export succeeds.",
      constraints: "Keep authentication enabled.",
      expectedProof: "The API regression passes.",
      sourceAuthor: { login: "external-author" },
    },
    sourceNamespace: "codex",
    accountScope,
    submissionPrincipal: { kind: "participant", id: "participant-one" },
    actor: { kind: "participant", id: "participant-one", displayNameSnapshot: "One" },
  });
}

describe("canonical parked intake", () => {
  it("creates a parked mandatory-lifecycle task and preserves principal separation", () => {
    const result = create("11111111-1111-4111-8111-111111111111");
    expect(result.created).toBe(true);
    const task = findTaskById(result.taskId);
    expect(task).toMatchObject({
      status: "backlog",
      paused: true,
      autoMode: true,
      executionOwner: "ai",
      plannerMode: "full",
      skipReview: false,
      useSubagents: false,
      runPlanImprove: true,
      runPostVerify: true,
      isFix: true,
    });
    expect(task?.description).toContain("The agreed bug handoff.");
    expect(findTaskIntakeSource(result.taskId)).toMatchObject({
      sourceNamespace: "codex",
      accountScope: "participant:one",
      submissionPrincipalKind: "participant",
      submissionPrincipalId: "participant-one",
      sourceAuthor: { login: "external-author" },
    });
  });

  it("deduplicates only inside the same project and account scope", () => {
    const first = create("11111111-1111-4111-8111-111111111111");
    const duplicate = create("11111111-1111-4111-8111-111111111111");
    const otherAccount = create(
      "11111111-1111-4111-8111-111111111111",
      "participant:two",
    );
    const otherProject = create("22222222-2222-4222-8222-222222222222");

    expect(duplicate).toEqual({ created: false, taskId: first.taskId });
    expect(otherAccount.created).toBe(true);
    expect(otherProject.created).toBe(true);
    expect(testDb.current.select({ value: count() }).from(tasks).get()?.value).toBe(3);
    expect(
      testDb.current
        .select({ value: count() })
        .from(taskIntakeSources)
        .where(eq(taskIntakeSources.sourceId, "codex-thread-1"))
        .get()?.value,
    ).toBe(3);
  });

  it("preserves immutable pull request identity on a parked card", () => {
    const result = createParkedIntake({
      envelope: {
        projectId: "11111111-1111-4111-8111-111111111111",
        sourceType: "github_pull_request",
        sourceId: "pull:1345",
        sourceUrl: "https://github.com/wonderful/kerry-iq/pull/1345",
        title: "Open pull request 1345",
        repositoryOwner: "wonderful",
        repositoryName: "kerry-iq",
        pullRequestNumber: 1345,
      },
      sourceNamespace: "codex",
      accountScope: "participant:one",
      submissionPrincipal: { kind: "participant", id: "participant-one" },
      actor: { kind: "participant", id: "participant-one", displayNameSnapshot: "One" },
    });

    expect(findTaskIntakeSource(result.taskId)).toMatchObject({
      repositoryOwner: "wonderful",
      repositoryName: "kerry-iq",
      pullRequestNumber: 1345,
    });
    expect(findTaskById(result.taskId)).toMatchObject({ status: "backlog", paused: true });
  });
});
