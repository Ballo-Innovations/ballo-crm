-- E18-02: Membership.teamId and Invite.teamId were free-text team names. Turn every name in use
-- into a Team row of its organisation, point the memberships and invites at it, record the
-- members in TeamMember, then add the foreign keys.

INSERT INTO "Team" ("id", "organisationId", "name", "createdAt")
SELECT 'team_' || md5(t."organisationId" || ':' || t."teamId"), t."organisationId", t."teamId", now()
FROM (
  SELECT DISTINCT "organisationId", "teamId" FROM "Membership" WHERE "teamId" IS NOT NULL
  UNION
  SELECT DISTINCT "organisationId", "teamId" FROM "Invite" WHERE "teamId" IS NOT NULL
) t
WHERE NOT EXISTS (
  SELECT 1 FROM "Team" x
  WHERE x."organisationId" = t."organisationId" AND (x."id" = t."teamId" OR x."name" = t."teamId")
);

UPDATE "Membership" m SET "teamId" = x."id"
FROM "Team" x
WHERE m."teamId" IS NOT NULL AND x."organisationId" = m."organisationId"
  AND x."name" = m."teamId" AND x."id" <> m."teamId";

UPDATE "Invite" i SET "teamId" = x."id"
FROM "Team" x
WHERE i."teamId" IS NOT NULL AND x."organisationId" = i."organisationId"
  AND x."name" = i."teamId" AND x."id" <> i."teamId";

INSERT INTO "TeamMember" ("id", "organisationId", "teamId", "userId", "addedAt")
SELECT 'tm_' || md5(m."teamId" || ':' || m."userId"), m."organisationId", m."teamId", m."userId", now()
FROM "Membership" m
WHERE m."teamId" IS NOT NULL
ON CONFLICT ("teamId", "userId") DO NOTHING;

-- Anything still not pointing at a team of its own organisation is cleared, not guessed.
UPDATE "Membership" m SET "teamId" = NULL
WHERE m."teamId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "Team" x WHERE x."id" = m."teamId" AND x."organisationId" = m."organisationId");
UPDATE "Invite" i SET "teamId" = NULL
WHERE i."teamId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "Team" x WHERE x."id" = i."teamId" AND x."organisationId" = i."organisationId");

CREATE INDEX "Membership_teamId_idx" ON "Membership"("teamId");
CREATE INDEX "Team_organisationId_managerId_idx" ON "Team"("organisationId", "managerId");

ALTER TABLE "Membership" ADD CONSTRAINT "Membership_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Invite" ADD CONSTRAINT "Invite_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
