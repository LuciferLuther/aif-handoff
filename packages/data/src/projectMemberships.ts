import { and, asc, eq } from "drizzle-orm";
import {
  projectMemberships,
  type ProjectMembership,
  type ProjectRole,
} from "@aif/shared";
import { getDb } from "@aif/shared/server";

function toMembership(
  row: typeof projectMemberships.$inferSelect,
): ProjectMembership {
  return {
    projectId: row.projectId,
    participantId: row.participantId,
    role: row.role,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function findProjectMembership(
  projectId: string,
  participantId: string,
): ProjectMembership | null {
  const row = getDb()
    .select()
    .from(projectMemberships)
    .where(
      and(
        eq(projectMemberships.projectId, projectId),
        eq(projectMemberships.participantId, participantId),
      ),
    )
    .get();
  return row ? toMembership(row) : null;
}

export function listProjectMemberships(projectId: string): ProjectMembership[] {
  return getDb()
    .select()
    .from(projectMemberships)
    .where(eq(projectMemberships.projectId, projectId))
    .orderBy(asc(projectMemberships.participantId))
    .all()
    .map(toMembership);
}

export function setProjectMembership(input: {
  projectId: string;
  participantId: string;
  role: ProjectRole;
}): ProjectMembership {
  const now = new Date().toISOString();
  getDb()
    .insert(projectMemberships)
    .values({
      projectId: input.projectId,
      participantId: input.participantId,
      role: input.role,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [projectMemberships.projectId, projectMemberships.participantId],
      set: { role: input.role, updatedAt: now },
    })
    .run();
  const membership = findProjectMembership(input.projectId, input.participantId);
  if (!membership) throw new Error("Project membership write was not persisted");
  return membership;
}

export function deleteProjectMembership(projectId: string, participantId: string): boolean {
  const result = getDb()
    .delete(projectMemberships)
    .where(
      and(
        eq(projectMemberships.projectId, projectId),
        eq(projectMemberships.participantId, participantId),
      ),
    )
    .run();
  return result.changes > 0;
}
