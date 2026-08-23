import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { projects } from "@aif/shared";
import { createTestDb } from "@aif/shared/server";
import type { ParticipantApiEnv } from "../middleware/participantAuth.js";

const testDb = { current: createTestDb() };

vi.mock("@aif/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aif/shared")>();
  const defaults = actual.validateEnv({});
  return {
    ...actual,
    getEnv: () => ({
      ...defaults,
      PARTICIPANTS_MODE_ENABLED: true,
      PARTICIPANT_SESSION_COOKIE_NAME: "test_participant_session",
      PARTICIPANT_SESSION_COOKIE_SECURE: false,
      PARTICIPANT_ALLOWED_ORIGINS: ["http://localhost:5180"],
      INTERNAL_BROADCAST_TOKEN: "internal-secret",
    }),
  };
});

vi.mock("@aif/shared/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aif/shared/server")>();
  return { ...actual, getDb: () => testDb.current };
});

const {
  applyBacklogTriage,
  buildBacklogTriageSnapshot,
  createParkedIntake,
  createParticipant,
  createParticipantSession,
  findTaskById,
  setProjectMembership,
} = await import("@aif/data");
const { participantAuth } = await import("../middleware/participantAuth.js");
const { projectScopeAuthorization } = await import("../middleware/projectAccess.js");
const { participantRouteAuthorization } = await import("../middleware/requireRole.js");
const { participantCsrf } = await import("../middleware/csrf.js");
const { intakeRouter } = await import("../routes/intake.js");
const { tasksRouter } = await import("../routes/tasks.js");

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "http://localhost:5180";

function app() {
  const instance = new Hono<ParticipantApiEnv>();
  instance.use("*", participantAuth);
  instance.use("*", projectScopeAuthorization());
  instance.use("*", participantRouteAuthorization());
  instance.use("*", participantCsrf());
  instance.put("/tasks/:id/probe", (c) => c.json({ ok: true }));
  instance.route("/projects", intakeRouter);
  instance.route("/tasks", tasksRouter);
  return instance;
}

async function session(role: "project_admin" | "engineer" | "product" | "viewer") {
  const id = crypto.randomUUID();
  const created = await createParticipant({
    username: `user-${id}`,
    displayName: role,
    password: "correct horse battery staple",
    role: "member",
  });
  if (!created.ok) throw new Error("participant creation failed");
  setProjectMembership({ projectId: PROJECT_ID, participantId: created.participant.id, role });
  const auth = createParticipantSession(created.participant.id, { ttlMs: 60_000 });
  if (!auth) throw new Error("session creation failed");
  return { participant: created.participant, auth };
}

async function globalAdminWithoutMembership() {
  const created = await createParticipant({
    username: `global-admin-${crypto.randomUUID()}`,
    displayName: "Global admin",
    password: "correct horse battery staple",
    role: "admin",
  });
  if (!created.ok) throw new Error("participant creation failed");
  const auth = createParticipantSession(created.participant.id, { ttlMs: 60_000 });
  if (!auth) throw new Error("session creation failed");
  return auth;
}

function headers(auth: { token: string; csrfToken: string }) {
  return {
    cookie: `test_participant_session=${auth.token}`,
    origin: ORIGIN,
    "x-csrf-token": auth.csrfToken,
    "content-type": "application/json",
  };
}

beforeEach(() => {
  testDb.current = createTestDb();
  testDb.current
    .insert(projects)
    .values({ id: PROJECT_ID, name: "Kerry IQ", rootPath: "/tmp/kerry" })
    .run();
});

describe("project intake routes", () => {
  it("lets a product member create one parked task and returns the existing task on replay", async () => {
    const { auth } = await session("product");
    const body = JSON.stringify({
      sourceType: "chat_handoff",
      sourceId: "thread-123",
      title: "Agreed export fix",
      selectedContextSummary: "Selected Codex handoff only.",
    });
    const first = await app().request(`/projects/${PROJECT_ID}/intake/codex`, {
      method: "POST",
      headers: headers(auth),
      body,
    });
    expect(first.status).toBe(201);
    const firstBody = await first.json();
    expect(firstBody).toMatchObject({ created: true, task: { paused: true, status: "backlog" } });
    expect(findTaskById(firstBody.task.id)?.description).toContain("Selected Codex handoff only.");

    const replay = await app().request(`/projects/${PROJECT_ID}/intake/codex`, {
      method: "POST",
      headers: headers(auth),
      body,
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({
      created: false,
      task: { id: firstBody.task.id },
    });
  });

  it("exposes backlog health and lets only the required project role answer a decision", async () => {
    const product = await session("product");
    const viewer = await session("viewer");
    const taskId = createParkedIntake({
      envelope: {
        projectId: PROJECT_ID,
        sourceType: "request",
        sourceId: "ambiguous-request",
        title: "Improve it",
        selectedContextSummary: "The requested behavior is not defined.",
      },
      sourceNamespace: "codex",
      accountScope: `participant:${product.participant.id}`,
      submissionPrincipal: { kind: "participant", id: product.participant.id },
      actor: {
        kind: "participant",
        id: product.participant.id,
        displayNameSnapshot: product.participant.displayName,
      },
    }).taskId;
    const snapshot = buildBacklogTriageSnapshot(PROJECT_ID);
    const decisionId = "22222222-2222-4222-8222-222222222222";
    applyBacklogTriage({
      snapshot,
      reconciliationRunId: "33333333-3333-4333-8333-333333333333",
      recommendations: [
        {
          taskId,
          disposition: "needs_information",
          reason: "A material product choice is missing.",
          confidence: 1,
          evidenceTaskIds: [taskId],
          canonicalTaskId: null,
          readinessContract: null,
        },
      ],
      decisions: [
        {
          id: decisionId,
          question: "Which flow should improve?",
          whyItMatters: "The answer changes scope.",
          recommendedChoiceId: null,
          evidenceTaskIds: [taskId],
          affectedTaskIds: [taskId],
          choices: [
            { id: "search", label: "Search", description: "Improve search." },
            { id: "export", label: "Export", description: "Improve export." },
          ],
          requiredRole: "product",
        },
      ],
    });

    const health = await app().request(`/projects/${PROJECT_ID}/triage`, {
      headers: headers(viewer.auth),
    });
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({
      health: { needsInformation: 1, ready: 0 },
      decisions: [{ id: decisionId, status: "open" }],
    });

    const viewerAnswer = await app().request(
      `/projects/${PROJECT_ID}/triage/decisions/${decisionId}/answer`,
      {
        method: "POST",
        headers: headers(viewer.auth),
        body: JSON.stringify({ choiceId: "search" }),
      },
    );
    expect(viewerAnswer.status).toBe(403);

    const missingCsrf = await app().request(
      `/projects/${PROJECT_ID}/triage/decisions/${decisionId}/answer`,
      {
        method: "POST",
        headers: {
          cookie: `test_participant_session=${product.auth.token}`,
          origin: ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({ choiceId: "search" }),
      },
    );
    expect(missingCsrf.status).toBe(403);

    const productAnswer = await app().request(
      `/projects/${PROJECT_ID}/triage/decisions/${decisionId}/answer`,
      {
        method: "POST",
        headers: headers(product.auth),
        body: JSON.stringify({ choiceId: "search" }),
      },
    );
    expect(productAnswer.status).toBe(200);
    expect(await productAnswer.json()).toMatchObject({
      status: "answered",
      answerChoiceId: "search",
    });
    expect(findTaskById(taskId)).toMatchObject({ paused: true, triageDisposition: "pending" });
  });

  it("lets a product member use the normal board form while keeping the card parked", async () => {
    testDb.current
      .update(projects)
      .set({ parallelEnabled: true, autoQueueMode: true })
      .where(eq(projects.id, PROJECT_ID))
      .run();
    const product = await session("product");
    const viewer = await session("viewer");
    const request = {
      method: "POST",
      body: JSON.stringify({
        projectId: PROJECT_ID,
        title: "Board request",
        description: "Deliver this to production.",
      }),
    } as const;

    const accepted = await app().request("/tasks", {
      ...request,
      headers: headers(product.auth),
    });
    expect(accepted.status).toBe(201);
    expect(await accepted.json()).toMatchObject({
      paused: true,
      triageDisposition: "pending",
      executionOwner: "ai",
      runPlanImprove: true,
    });

    const denied = await app().request("/tasks", {
      ...request,
      headers: headers(viewer.auth),
    });
    expect(denied.status).toBe(403);
  });

  it("denies anonymous and viewer intake on the server", async () => {
    const anonymous = await app().request(`/projects/${PROJECT_ID}/intake/aif`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ sourceType: "task", title: "Anonymous" }),
    });
    expect(anonymous.status).toBe(401);

    const anonymousTriage = await app().request(`/projects/${PROJECT_ID}/triage`);
    expect(anonymousTriage.status).toBe(401);

    const { auth } = await session("viewer");
    const viewer = await app().request(`/projects/${PROJECT_ID}/intake/aif`, {
      method: "POST",
      headers: headers(auth),
      body: JSON.stringify({ sourceType: "task", title: "Viewer" }),
    });
    expect(viewer.status).toBe(403);

    const otherProjectId = "22222222-2222-4222-8222-222222222222";
    testDb.current
      .insert(projects)
      .values({ id: otherProjectId, name: "Other", rootPath: "/tmp/other" })
      .run();
    const crossProject = await app().request(`/projects/${otherProjectId}/triage`, {
      headers: headers(auth),
    });
    expect(crossProject.status).toBe(403);
  });

  it("rejects pull request intake without immutable repository identity", async () => {
    const { auth } = await session("product");
    const response = await app().request(`/projects/${PROJECT_ID}/intake/codex`, {
      method: "POST",
      headers: headers(auth),
      body: JSON.stringify({
        sourceType: "github_pull_request",
        title: "Unidentified pull request",
      }),
    });

    expect(response.status).toBe(400);
  });

  it("protects membership changes and the last project administrator", async () => {
    const admin = await session("project_admin");
    const product = await session("product");
    const denied = await app().request(
      `/projects/${PROJECT_ID}/memberships/${admin.participant.id}`,
      {
        method: "PUT",
        headers: headers(product.auth),
        body: JSON.stringify({ role: "viewer" }),
      },
    );
    expect(denied.status).toBe(403);

    const lastAdmin = await app().request(
      `/projects/${PROJECT_ID}/memberships/${admin.participant.id}`,
      {
        method: "PUT",
        headers: headers(admin.auth),
        body: JSON.stringify({ role: "engineer" }),
      },
    );
    expect(lastAdmin.status).toBe(409);
    expect(await lastAdmin.json()).toMatchObject({ code: "last_project_admin" });
  });

  it("lets a global administrator recover project membership access", async () => {
    const auth = await globalAdminWithoutMembership();
    const response = await app().request(`/projects/${PROJECT_ID}/memberships`, {
      headers: headers(auth),
    });

    expect(response.status).toBe(200);
  });

  it("lets engineers mutate project tasks but denies product members", async () => {
    const product = await session("product");
    const engineer = await session("engineer");
    const intake = await app().request(`/projects/${PROJECT_ID}/intake/aif`, {
      method: "POST",
      headers: headers(product.auth),
      body: JSON.stringify({ sourceType: "task", title: "Parked task" }),
    });
    const taskId = ((await intake.json()) as { task: { id: string } }).task.id;

    const denied = await app().request(`/tasks/${taskId}/probe`, {
      method: "PUT",
      headers: headers(product.auth),
    });
    const allowed = await app().request(`/tasks/${taskId}/probe`, {
      method: "PUT",
      headers: headers(engineer.auth),
    });

    expect(denied.status).toBe(403);
    expect(allowed.status).toBe(200);
  });
});
