import { beforeEach, describe, expect, it, vi } from "vitest";
import { participants, projects } from "@aif/shared";
import { createTestDb } from "@aif/shared/server";

const testDb = { current: createTestDb() };
vi.mock("@aif/shared/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aif/shared/server")>();
  return { ...actual, getDb: () => testDb.current };
});

const {
  deleteProjectMembership,
  findProjectMembership,
  listProjectMemberships,
  setProjectMembership,
} = await import("../index.js");

beforeEach(() => {
  testDb.current = createTestDb();
  testDb.current
    .insert(projects)
    .values({ id: "11111111-1111-4111-8111-111111111111", name: "One", rootPath: "/tmp/one" })
    .run();
  testDb.current
    .insert(participants)
    .values({
      id: "22222222-2222-4222-8222-222222222222",
      username: "engineer",
      normalizedUsername: "engineer",
      displayName: "Engineer",
      passwordHash: "hash",
      role: "member",
    })
    .run();
});

describe("project memberships", () => {
  it("creates, updates, lists, and removes a project-scoped role", () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const participantId = "22222222-2222-4222-8222-222222222222";
    expect(setProjectMembership({ projectId, participantId, role: "product" })).toMatchObject({
      projectId,
      participantId,
      role: "product",
    });
    expect(setProjectMembership({ projectId, participantId, role: "engineer" }).role).toBe(
      "engineer",
    );
    expect(findProjectMembership(projectId, participantId)?.role).toBe("engineer");
    expect(listProjectMemberships(projectId)).toHaveLength(1);
    expect(deleteProjectMembership(projectId, participantId)).toBe(true);
    expect(findProjectMembership(projectId, participantId)).toBeNull();
  });
});
