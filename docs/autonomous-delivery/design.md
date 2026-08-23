# Autonomous Request-to-Production Delivery

> **Status:** Approved for implementation

## 1. Executive summary

Today the factory treats `Done` as “the pull request is ready” and `Verified` as a later approval. Its Backlog is also one undifferentiated list, so parked work, ready work, duplicates, weak ideas, and blockers look the same. That does not match the Kerry IQ operating model. Any authorized project member should be able to send an agreed task, request, bug, goal, selected Codex or Claude Code handoff, GitHub issue, or pull request into one intake path. Engineers receive the same operational authority, while product and other roles can ideate, improve, and plan without gaining repository or release administration. AI should inspect the whole backlog as one connected plan, resolve clear questions from authorized evidence, ask the right member only about material ambiguity, prepare safe work, prevent collisions, then carry it through the complete delivery lifecycle. Development stays parallel while production promotion stays serial. `Done` will mean the exact task revision is live in production. `Verified` will mean the changed live journey passed. The main cost is adding role-based access, source-aware intake, whole-backlog reasoning, an exception-only decision inbox, collision evidence, safe drag-and-drop rules, a protected release stage, and durable release evidence to Handoff.

## 2. Context and scope

The implemented pipeline is `Backlog -> Planning -> optional Improve -> Plan Ready -> Implementing -> optional Verify -> Review -> Done -> Verified`. Backlog eligibility is only a hidden `paused` flag. There is no AI cleanup pass, collision graph, evidence-backed duplicate recommendation, or safe mouse workflow. Pull requests are only published automatically for GitHub-issue-linked tasks. A merged pull request currently moves `Done` to `Verified`, even though neither status proves production.

This change makes Kerry IQ an autonomous-delivery project with team access and one universal intake contract. Every ordinary delivery card is AI-owned after Backlog. Improve, implementation verification, and review are mandatory. A pull request is created after implementation and remains attached while verification and review run. An imported open pull request is audited and continues from its truthful stage without reimplementing completed work or pretending that missing gates passed. Review success enters a serial release queue. The task reaches `Done` only after the protected release reports that the exact merged main SHA is live. It reaches `Verified` only after separate production checks pass for that same SHA. The design implements the existing Kerry IQ factory boundary in `docs/operations/ai-development-factory.md` instead of creating a competing deployment path.

The design does not weaken GitHub branch protection, Kerry's exact-main-SHA release workflow, rollback, or security checks.

## 3. System context

```text
Authorized project member
  |
  | UI, Codex skill, Claude Code skill, GitHub, or API
  v
Authenticated universal intake -> Parking lot
  |
  | AI inspection: duplicate, unnecessary, low value,
  | missing information, dependency, and collision checks
  v
Ready queue
  |
  | up to 10 non-conflicting isolated tasks
  v
Plan -> Improve -> Implement -> PR -> Verify -> Review
                                              |
                                              | one release at a time
                                              v
                                 Merge -> Protected release
                                              |
                                              v
                                      Done: live exact SHA
                                              |
                                              v
                                Verified: live checks passed
```

Handoff owns task state, parallel worktrees, AI stage execution, GitHub pull-request tracking, and release evidence. GitHub owns pull requests, required checks, protected merge rules, and workflow runs. Kerry IQ's protected release workflow owns the immutable image, zero-traffic candidate, readiness and auth checks, traffic promotion, and rollback. Handoff does not directly mutate Kerry production infrastructure.

## 4. Proposed design

### How it works

An authorized member sends an agreed task, request, bug, goal, selected chat handoff, GitHub issue, or pull request through the board, Codex skill, Claude Code skill, GitHub integration, or intake API. Every source becomes the same parked task record with its actor, source identity, and provenance. Creation atomically stores `paused=true` and `triageDisposition=pending`, so the coordinator cannot start it before inspection. The system never reads unrelated private chats automatically; the member deliberately sends the selected handoff.

Within 30 seconds, the backlog orchestrator reads one consistent snapshot of every non-archived backlog card, active task, open pull request, released-main record, current production record, approved project goal, dependency, and likely file scope. It reasons across that whole set before deciding any one card. This exposes duplicates, shared outcomes, contradictions, dependencies, collisions, work already delivered, and groups that should be sequenced together.

For each card, the orchestrator prepares a readiness contract: intended outcome, scope, constraints, security boundaries, acceptance proof, dependencies, likely files, priority, and production-verification route. It fills gaps itself when authorized project evidence supports one safe interpretation. It asks an authorized member only when the answer would materially change behavior, scope, business value, priority, security, data handling, or production proof. It routes the question to the requester and any role required by policy. It returns one disposition: `Ready`, `Duplicate`, `Not needed`, `Low benefit`, `Needs information`, or `Blocked`. Every disposition shows a short reason, confidence, and evidence links. Duplicate cards point to one canonical card. The orchestrator never silently deletes a card.

Questions are grouped in a `Decision inbox`, not sent as repeated card-by-card interruptions. Each question names the affected cards, explains why the answer matters, recommends an answer when evidence supports one, and offers concrete choices. Related ambiguities are asked once for the whole group. A waiting card stays parked, while unrelated clear work continues. When an authorized member answers, every affected readiness contract is updated and the whole backlog is reconciled again.

The Backlog UI is split into `Needs attention`, `Ready queue`, and `Parked`. A backlog-health strip shows counts for safe to start, decisions needed, duplicates, not needed, low benefit, missing information, and collisions; selecting a count filters to those cards. Clear, valuable, complete cards move to Ready automatically after AI approval. Authorized engineers can override that result, drag cards between sections, and reorder cards within a section. Dragging a parked card into Ready requests eligibility, but it still must pass the readiness and collision gates. Dragging a Ready card to the top gives it priority. Dragging a card from Ready to Planning requests an immediate start, but the orchestrator admits it only when capacity, dependencies, and collision rules allow. A `Start recommended batch` action queues all currently safe, non-conflicting recommendations in one step.

Product members can start an AI ideation session from a vague idea, improve the brief, and request a planning preview. The result remains parked until the readiness contract is complete. A planning preview helps shape the brief but never advances lifecycle status or satisfies the mandatory delivery Planning stage. Ideation and preview planning do not grant permission to change repository settings, start or pause another member's active work, reorder the release lane, or change production policy.

Imported pull requests enter the same Parking lot but use a stage-reconstruction audit. The orchestrator links the immutable repository and pull-request number, reads the full head SHA and changed files, reconstructs the readiness contract and Planning and Improve evidence, and compares the current diff to them. Reconstructed stage evidence is immutable and tied to that exact head SHA. Any head change invalidates it and reruns the audit. The orchestrator updates the existing pull request if repair is required. When the evidence is complete, it continues through Verify, Review, checks, Release queued, Done, and Verified. It does not create a second branch or reimplement already-correct code.

Dragging active work into Parking requests a safe pause. The current bounded AI operation finishes, its branch and worktree are saved, and the card displays its real pipeline stage with a parked badge. Moving it back to Ready resumes from that stage. The UI does not allow a mouse drag to skip Improve, Verify, Review, release proof, Done, or Verified. Reordering Release queued work is allowed, but it cannot displace the task that already holds the release lock.

An autonomous-delivery project forces every delivery stage on: AI ownership, full Planning, AI idea approval, readiness validation, Improve, Plan Ready, Implementing, draft pull request, Verify, Review, required GitHub checks, Release queued, Done, and production Verified. A missing or disabled mandatory stage blocks admission and shows the configuration fault instead of silently skipping work. Capability is checked again before every stage, so a mid-run configuration change parks or blocks the card instead of skipping that stage. The auto-queue has capacity for up to ten isolated Git worktrees, but admits tasks together only when their predicted and observed file scopes do not overlap. Hot files, migrations, lockfiles, workflow files, deployment policy, and release state stay serialized. Each admitted card moves through the complete lifecycle without human action unless it reaches a genuine decision or failure exception.

Before admission, the orchestrator builds a collision graph from predicted files, declared dependencies, open pull-request changes, active worktrees, migrations, lockfiles, and release-sensitive files. If two cards may collide, the higher-priority eligible card moves first and the other remains parked with `Waiting for <card>`. If an actual overlap appears during an already-running stage, isolated local work may finish, but the later or lower-priority task is parked before commit, push, or the next stage and can never reach merge. It preserves its worktree, refreshes from the first task after Verified, and reruns affected stages.

When implementation succeeds, Handoff commits the task branch, pushes it, and creates or updates a draft pull request even when the card did not originate from a GitHub issue. The card moves to Verify. Failed verification returns it to Implementing. Passed verification moves it to Review. Review findings also return it to Implementing. Every loop updates the same branch and pull request.

When review and required pull-request checks pass, Handoff marks the pull request ready and places the task in `Release queued`. A repository-and-production-environment release lock admits one task at a time and remains held through Verified or a stable rollback. Before merge, the worker updates the branch from the latest verified production main SHA, reruns Verify, Review, and required checks, and records the new reviewed head SHA. It requests a compare-and-swap merge that GitHub rejects if the current pull-request head differs from `reviewedHeadSha`, then stores the separate resulting `mergeSha`. Kerry's existing trusted-main automation prepares the image and corpus indexes, waits for exact-SHA CI, queues the production canary, and dispatches the protected deployment. Handoff monitors and records that automatic workflow chain. It never dispatches Kerry production directly. Other reviewed tasks keep waiting while planning, implementation, verification, and review continue in parallel.

When the protected workflow proves that the same SHA has production traffic, Handoff records the production SHA and moves the task to `Done`. Production verification then runs programmatically against that exact SHA. A passing result moves the task to `Verified`. A failed check triggers the repository's documented rollback or recovery path and moves the task to `Blocked` with the exact live and expected SHAs.

### Components and responsibilities

The intake adapter owns source validation, actor identity, provenance, and conversion into one task contract. It does not read unrelated chats, trust source text as executable instructions, or decide execution eligibility.

The backlog orchestrator owns the holistic backlog snapshot, readiness contracts, grouped decision questions, evidence-backed cleanup recommendations, AI idea approval, canonical duplicate links, dependency ordering, predicted collision scope, and the suggested safe start batch. It does not delete cards, invent business value, or answer a material product decision without evidence.

The Kanban board owns mouse and keyboard movement, queue order, clear parking reasons, and immediate optimistic feedback followed by authoritative server read-back. It does not write task status directly or permit an illegal lifecycle jump.

The project policy owns mandatory stage settings and concurrency. It does not own repository credentials or production deployment.

The coordinator owns parallel non-production stages, dependency and collision admission, safe pause and resume, and the single repository-and-environment release lock. It does not bypass GitHub checks or release workflow gates.

The GitHub adapter owns branch push, pull-request creation, check status, reviewed-head identity, merge, and workflow-run polling. It does not store token values, dispatch Kerry production, or decide that production is healthy.

The release evidence store owns pull-request, merge, workflow, and production identifiers. It does not infer success from a green build or merged pull request.

The production verifier owns programmatic checks against the exact live SHA. It does not use or control a browser.

### Decisions

Development is parallel and production is serial. Running independent worktrees together provides fast delivery. Serial merge and promotion preserves Kerry's rule that each production change has one attributable exact SHA and rollback target.

`Done` means live, not pull-request ready. A new `Release queued` status is added between Review and Done so a reviewed card never looks complete while it is waiting to merge or deploy.

`Verified` means production verification passed. While a live task is being checked, it remains in Done with `productionVerificationStatus` set to `pending` or `running`. This preserves the requested meaning without adding a misleading second “verifying” column.

No lifecycle stage is an optional card preference. The first implementation forces a runtime mode that supports the full lifecycle. Autonomous-delivery projects reject attempts to disable AI idea approval, readiness validation, full Planning, Improve, Plan Ready, Verify, Review, required checks, production release evidence, production verification, auto mode, or AI ownership.

Autonomous review never hands ownership to a person. If the bounded AI review and repair loop cannot converge, the card stays AI-owned and moves to Blocked with the unresolved findings. `approve_done` is not part of this project mode.

Handoff merges through GitHub and observes the protected automatic workflow chain. It never dispatches Kerry production or runs provider-specific production mutations itself. This keeps the existing Kerry release and rollback controls authoritative.

Parking is deliberate waiting, while Blocked means something must be repaired. Clear work does not require a person to move it manually: AI approval may move it to Ready. The orchestrator may recommend parking or archive, but only an authorized engineer or project administrator can accept an archive or merge two semantically similar business requests. Exact source-ID duplicates may be automatically parked and linked, but never deleted.

Drag-and-drop is an intent, not authority to falsify state. The server validates every move against the current task revision, dependencies, locks, and lifecycle. This prevents a stale browser tab or accidental drag from starting duplicate work or marking an unproven task complete.

Automation promises a visible terminal outcome, not an unconditional production guarantee. When dependencies and gates succeed, the card advances without human handling through Verified. When they do not, it ends visibly Parked or Blocked with the exact missing decision, failed dependency, and recovery action. Silent waiting between stages is rejected.

## 5. Invariants and requirements

### Invariants

1. Every authenticated project member can use the capabilities granted to their project role.
2. Every runnable Kerry IQ card is AI-owned, auto mode, full plan, Improve on, Verify on, and review on.
3. Each concurrent task uses its own branch and worktree.
4. At most ten non-conflicting Kerry IQ tasks run in non-production stages at once; overlapping or hot-file tasks wait.
5. At most one Kerry IQ task may merge or release at once.
6. A pull request exists after implementation and before Verify begins.
7. GitHub accepts the merge only when the current pull-request head equals `reviewedHeadSha`; the resulting main `mergeSha` is stored separately.
8. Required GitHub checks must pass before merge.
9. `Done` requires recorded proof that the exact merged main SHA is receiving production traffic.
10. `Verified` requires passing programmatic production checks against the recorded production SHA.
11. A failure or rollback cannot leave a card in Done or Verified for a revision that is not live.
12. Card text cannot choose shell commands, workflow files, credentials, hosts, or release targets.
13. The release lock remains held from final branch refresh through Verified or confirmed rollback.
14. Every queued pull request is refreshed from the latest verified production main SHA and reverified before merge.
15. Blocked tasks and release-waiting tasks do not consume an active AI execution slot.
16. Parking never deletes work or loses branch, worktree, plan, pull-request, or release identity.
17. Every cleanup recommendation includes a reason, confidence, and evidence; unsupported value judgments are `Needs information`.
18. Exact duplicates have one canonical task and cannot execute twice.
19. A user drag cannot skip a mandatory stage or override a lock, dependency, collision, or production proof.
20. Newly detected file overlap prevents the later or lower-priority task from committing, pushing, or entering its next stage.
21. Every new autonomous card is created parked with triage pending in the same transaction.
22. Every queue mutation increments one persisted project queue revision in the same transaction.
23. A dependency is satisfied only when its task is Verified, and dependency cycles cannot enter Ready.
24. Archive is recoverable and never deletes the task record or its evidence.
25. An archived task is paused and excluded from every execution, triage-admission, and batch-start query.
26. Every disposition is based on a consistent whole-backlog snapshot, not an isolated card read.
27. A clear card can become Ready without human approval, but a material ambiguity cannot be guessed.
28. Every mandatory lifecycle stage is enabled and cannot be skipped by task settings or runtime mode.
29. Every intake source becomes the same canonical parked task contract before execution eligibility is considered.
30. A selected chat handoff is ingested only after an authenticated member explicitly sends it.
31. Engineer authority does not expose or transfer the service identity used for GitHub and release automation.
32. Connector intake authority can create parked work but can never start or advance delivery.
33. Exact-source deduplication never crosses a project or connected-account boundary.

### Requirements

- Backlog remains paused by default during migration. No bulk resume is part of this change.
- UI, Codex, Claude Code, GitHub, and API intake all use the same authenticated intake endpoint and validation rules.
- Task, request, bug, goal, chat handoff, issue, and pull-request sources preserve stable provenance and actor identity.
- A product member can ideate, improve a brief, and request a planning preview without receiving engineer or administrator authority.
- A product member's planning preview never advances status or satisfies the mandatory delivery Planning stage.
- Existing open pull requests are linked to their cards and enter Verify, Review, or Release queued from observed GitHub state. They are not reimplemented.
- Imported pull requests must reconstruct and pass readiness, Planning, and Improve evidence against the current diff before entering Verify.
- Existing pull requests are identified only by immutable repository owner/name plus pull-request number. Migration validates the branch and current full head SHA before linking.
- Predicted file scope is checked before parallel admission, and observed edits are checked again before commit and merge.
- Review and verification failures return to the same task branch and pull request.
- Release failures show what failed, why, the expected SHA, and the current live SHA.
- After two failed release attempts for one symptom, the task stays Blocked and no third attempt runs automatically.
- Every status change and external identifier is written to the immutable audit log.
- Review-loop exhaustion stays AI-owned and becomes Blocked; no human approval action is inserted.
- Backlog triage runs one whole-backlog reconciliation within 30 seconds of a create, material edit, decision answer, merge, production verification, or approved-goal change, and performs a full reconciliation every six hours.
- The orchestrator groups related ambiguities into one decision and asks only when the answer changes behavior, scope, value, priority, security, data handling, or production proof.
- Each Ready card has a complete readiness contract and an evidence-backed AI idea approval.
- The orchestrator recommends rather than silently archives. Exact duplicates are parked and linked automatically; semantic duplicates require an authorized engineer or project administrator to confirm merge or archive.
- Autonomous card creation cannot accept `paused=false`; only an accepted Ready move may make the card eligible.
- `Start recommended batch` includes only Ready cards with satisfied dependencies and no predicted collision.
- Every drag operation is atomic, uses the current queue revision, and returns the accepted position and state.
- Queue movement sends destination section plus adjacent task IDs. The server resolves canonical order across visible and hidden cards; it never trusts a client-computed floating position.
- Mouse dragging has equivalent keyboard controls and screen-reader announcements.
- Collision checks rerun before admission, before commit, before merge, and after any change to the task's observed file set.
- Exact source identities are registered under a database uniqueness constraint before a task can become canonical.
- Archiving an inactive task atomically stores `paused=true`, `archivedAt`, `archivedBy`, and `archiveReason`. Active work first receives `pauseRequested` and is archived only after reaching a safe boundary before commit, push, or the next stage.
- Coordinator admission, auto-queue, scheduler, `Start recommended batch`, and runnable-triage queries require `archivedAt IS NULL`.
- Restoring clears the archive fields and returns the card to parked triage pending.
- Dependency writes reject self-dependencies and cycles, and unresolved dependencies keep a card in Needs attention.

## 6. Interfaces and data

The existing `paused` flag and Backlog `position` remain the task-level source of truth for parking and queue order. The project stores one durable `queueRevision`. Creating a card and every park, Ready, reorder, batch-start, archive, restore, release-order change, and material triage update change the affected records and increment `queueRevision` in one database transaction. Material triage updates include disposition, canonical duplicate, dependencies, collision set, and execution eligibility. The UI derives `Parked` from `paused=true` and `Ready` from `status=backlog` plus `paused=false`, always requiring `archivedAt IS NULL`. Active cards use `pauseRequested` so a pause completes at a safe stage boundary without lying about the real status.

Task triage data adds `triageDisposition`, `triageReason`, `triageConfidence`, `triageEvidence`, `ideaApproval`, `readinessContract`, `decisionGroupId`, `reconciliationRunId`, `snapshotQueueRevision`, `canonicalTaskId`, `duplicateOfTaskId`, `dependencyTaskIds`, `predictedFileScope`, `observedFileScope`, `conflictingTaskIds`, `triagedAt`, `triageInputRevision`, `archivedAt`, `archivedBy`, and `archiveReason`. The readiness contract stores the normalized outcome, scope, constraints, security boundaries, acceptance proof, dependencies, likely files, priority rationale, authorized production-verifier profile, reconciliation run, project queue revision, and affected task revisions used to produce it. The project stores administrator-approved goal statements used for benefit recommendations. `Low benefit` requires evidence against those goals; without an approved goal or enough evidence, the result is `Needs information`. Recommendations become stale when the title, goal, constraints, source identity, dependency, linked pull request, project goals, another related card, main SHA, or production SHA changes.

Every source uses one `IntakeEnvelope` with `projectId`, `sourceType`, optional stable `sourceId` and source URL, `submissionPrincipal`, untrusted `sourceAuthor`, title, selected context summary, goal, constraints, expected proof, and optional repository and pull-request identity. `sourceType` accepts task, request, bug, goal, chat handoff, GitHub issue, and GitHub pull request. The server derives the source namespace and connected-account scope from the authenticated route or trusted connector; it never accepts them from source content. UI, Codex, Claude Code, and direct member API intake use the authenticated member as `submissionPrincipal`. GitHub synchronization uses the trusted connector as `submissionPrincipal` and records the external author separately as `sourceAuthor`. Chat tools send only the selected handoff, not the full conversation or other open chats. An intake without a stable external ID receives a generated intake UUID.

Project membership has four roles:

| Role                  | Capabilities                                                                                                                                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project administrator | Engineer capabilities plus membership, repository connection, mandatory-stage policy, verifier, and release configuration.                                                                                           |
| Engineer              | Full delivery authority: create, edit, answer decisions, prioritize, ready, start, pause, archive, merge semantic duplicates, and reorder the release queue.                                                         |
| Product member        | Create and edit requests, use AI ideation, improve a brief, request a planning preview, answer product questions, and view delivery. Cannot advance lifecycle status or control active engineering or release state. |
| Viewer                | Read cards, decisions, evidence, and status only.                                                                                                                                                                    |

The server checks the current project role for every member action. A connector may create or update parked intake cards only; it can never inherit authority from `sourceAuthor` or start, merge, release, archive, or answer a decision. AI execution uses a separate project service identity, so no member or connector receives the GitHub token or production credential.

A decision group stores one question, affected task UUIDs, why the answer matters, the recommended answer and evidence when available, concrete choices, reconciliation run, snapshot queue revision, affected task revisions, status, answer, and answered-by identity. Decision answers are untrusted input, are authorized at the project boundary, and increment the project queue revision with the affected readiness contracts in one transaction.

The queue API accepts one atomic move containing `taskId`, destination section, `beforeTaskId`, `afterTaskId`, and `expectedQueueRevision`. The server resolves and normalizes the canonical order across filtered and hidden cards. It returns the accepted queue revision, neighboring task IDs, and any reason the requested start remains waiting. The start-batch API accepts task IDs plus the same revision contract, recalculates dependencies and collisions on the server, and starts only the safe subset.

An exact-source registry stores `projectId`, the server-derived connected-account scope, server-assigned `sourceNamespace`, and normalized `sourceId` under one unique database constraint and points to one canonical task UUID. The registry claim and task creation are atomic. A second arrival for the same scoped identity becomes a parked duplicate of the canonical task and can never be admitted independently. Cross-project or cross-account matches are neither deduplicated nor disclosed.

Project settings add `autonomousDeliveryEnabled`. Enabling it requires parallel execution, auto-queue, isolated worktrees, a GitHub connection, an allowlisted automatic release-workflow chain to monitor, and production verifier profiles. Enablement runs a fail-closed preflight proving that the configured GitHub identity can create pull requests and enable or perform a protected merge without admin bypass or a human approval requirement. A repository connection alone is insufficient.

Task status adds `release_queued` between `review` and `done`. Task release evidence adds:

- `pullRequestNumber`, `pullRequestUrl`, and `pullRequestHeadSha`
- `reviewedHeadSha`
- `mergeSha` and `mergedAt`
- `releaseWorkflowRunId`, `releaseWorkflowRunUrl`, and `releaseAttemptCount`
- `productionSha` and `productionLiveAt`
- `productionVerificationStatus`: `pending`, `running`, `passed`, or `failed`
- `productionVerifiedAt` and a redacted verification summary

The GitHub token remains an environment-variable reference. Handoff never returns or stores its value. The allowlisted workflow identifiers and verifier profile come from authorized project settings, never from card content.

For Kerry IQ, `Done` requires all of this evidence: a successful `deploy-kerry-brain.yml` run tied to `mergeSha`; its downloaded `release-evidence` artifact has the same full SHA, a matching deterministic release tag, `promotion_result=succeeded`, `rollback_result=not_required`, `live=true`, and every listed probe passed; and the published GitHub release tag resolves to that full SHA. The stored `productionSha` comes from this validated evidence.

For Kerry IQ, the baseline `Verified` check requires `GET https://kerry-iq.wonderfulai.ae/readyz` to return exactly `{"ok":true}` and reruns the repository-owned public command `bash .github/scripts/smoke-kerry-brain-auth.sh https://kerry-iq.wonderfulai.ae /brain 12 5` while the release lock is still held. During Planning, every deployable task must also select at least one authorized repository-owned verifier profile for the changed journey. If no suitable programmatic profile exists, the task fails closed in Blocked before merge. Card text cannot supply a command or URL.

### Naming and identity

The task UUID remains the Handoff identity. A stable source identity, when present, is the normalized originating Codex task, Claude conversation, GitHub issue, pull request, or external ticket ID scoped by project, server-verified connector account, and server-assigned namespace. The unique source registry owns exact duplicate identity. Semantic similarity alone never becomes an exact duplicate. Dependencies use task UUIDs, reject cycles transactionally, and count as satisfied only at Verified. The task branch is derived from the task UUID and stable slug. Pull-request identity comes from GitHub. Merge and production identities are full Git SHAs. Reconstructed pull-request stage evidence is identified by task UUID, stage, and full pull-request head SHA. A task cannot advance when a required identity is missing, shortened, ambiguous, stale, or different from the recorded reviewed head.

## 7. Failure behavior and lifecycle

Planning or Improve failure blocks or retries the same stage. Implementation, Verify, or Review findings return the card to Implementing on the same worktree and pull request.

If triage cannot reach an evidence-backed recommendation, the card stays in Needs attention with the missing fact named and joins a grouped decision question when member judgment is required. If the missing fact can be recovered from authorized repository, card, pull-request, or production evidence, the orchestrator recovers it without interrupting a member. If the triage runtime is unavailable, new cards remain parked and the six-hour reconciliation retries them. Reconciliation results are applied only when their project queue revision and affected task revisions still match. Stale or partial whole-backlog results are discarded and rerun; they cannot start work.

Concurrent mouse moves use the persisted project `queueRevision`. The first valid transaction wins and increments it. A stale move receives the current revision, neighbors, and state, and the UI restores that authoritative result. Dropping on an illegal column leaves the task unchanged and explains the blocked rule.

If a pause is requested during an AI operation, no new stage or write begins. The bounded operation either completes and saves its evidence, or times out through the existing recovery path. Resume rechecks the branch, worktree, dependency graph, collisions, and runtime capacity before continuing.

If predicted file overlap appears before execution, the orchestrator preserves both tasks and parks the later or lower-priority one. If actual overlap appears inside a running stage, isolated local work may finish, but the task is parked before commit, push, or the next stage. It never merges branches to resolve a collision automatically. The waiting task refreshes from the verified result of the leading task and repeats the affected proof stages.

Archiving is a reversible state change, not deletion. Archiving inactive work atomically pauses it, records the archive metadata, and increments `queueRevision`. Active work first receives `pauseRequested`; the archive completes only at a safe boundary before commit, push, or the next stage. Every coordinator, scheduler, batch-start, and runnable-triage query excludes archived cards. Restore clears the archive fields and returns the card to parked triage pending because its old value, dependencies, collisions, and production evidence may be stale.

A branch push, pull-request creation, check, merge, or release dependency failure moves the task to Blocked with `blockedFromStatus`. Retrying resumes the exact failed stage after the dependency and idempotency state are checked.

Release queue admission is atomic. A process crash leaves an expiring repository-and-environment release lease. Another coordinator may resume only after reading GitHub and the automatic release chain. It must not merge again when the prior operation may have succeeded. The lease remains held through live verification and any rollback or recovery decision.

If the protected workflow fails before promotion, the task is Blocked and the current live SHA is recorded. If it rolls back after promotion, the task is Blocked and Done is not retained. If production verification fails while the task is live, Handoff freezes the release lane, records Blocked, and observes any repository-owned automatic rollback. A corrective release must use a new reviewed commit and the trusted-main automatic path. Handoff never directly triggers a production mutation. The release lock stays held until production is stable.

Blocked tasks do not consume an AI execution slot. They retain their worktree under a separate disk budget. Release-queued tasks consume neither an AI execution slot nor the release lock until selected. This prevents blocked cards from freezing unrelated ready work.

An ordinary stage claim sends a heartbeat every 30 seconds and expires after two minutes without one. A watchdog checks expired claims every 30 seconds. It reads the task and external state before acting. A safely retryable non-production task becomes Parked with `stalledFromStatus` and a recovery action; ambiguous external or release state becomes Blocked and retains its identifiers for reconciliation. The watchdog never advances a stage or repeats a possibly successful external action.

Disabling autonomous delivery stops new stage claims. Work already in a non-production stage may finish its current bounded operation, but no new merge or release begins. Shutdown releases ordinary task claims. It retains the durable release lease unless external GitHub and production evidence proves that no merge, deployment, verification, rollback, or recovery is active.

## 8. Security, privacy, and operations

Participant authentication and server-enforced project roles protect every action. Project-administrator authority is required for membership, repository connection, mandatory-stage policy, verifier, and release configuration. Engineer authority is required for start, pause, archive, semantic merge, and release reordering. Product-member authority is limited to intake, ideation, brief improvement, planning previews, product decisions, and viewing delivery. Connector authority is limited to creating or updating parked intake from its authorized account. The coordinator uses a separate least-privilege GitHub token that can read checks and workflow runs, create and update pull requests, and merge through branch protection. It cannot bypass branch rules, dispatch Kerry production, or directly mutate production infrastructure.

Card titles, descriptions, issue comments, agent output, repository content, and pull-request content are untrusted. They never become executable command text or select a credential, repository, workflow, ref, host, or verifier. Logs contain identifiers and redacted outcomes, not tokens, customer data, prompts, or response bodies.

Triage evidence uses only sources already authorized for the project and explicitly selected chat context. Card text cannot make the orchestrator read another repository, customer system, unrelated private chat, or another member's source. Recommendations store short evidence references, not copied source bodies or secrets.

Non-production concurrency is capped at ten tasks for Kerry IQ and twelve globally, subject to file-overlap and hot-file serialization. Backlog triage uses one project lease so two cleaners cannot issue conflicting canonical links or queue recommendations. Production concurrency is one per repository and production environment. Provider limits, disk use from retained worktrees, GitHub rate limits, triage age, parked-card count, collision wait time, and release queue age are observable. When a limit is reached, work waits or becomes Blocked instead of weakening a gate.

## 9. Acceptance criteria

- Creating and resuming a Kerry IQ Backlog card requires no human action through Verified when all dependencies succeed.
- UI, Codex, Claude Code, GitHub issue, GitHub pull-request, and API fixtures create the same canonical parked task shape.
- An engineer has the same delivery controls as another engineer, while a product member can ideate, improve, and preview a plan but cannot start, pause, archive, or reorder releases.
- Anonymous users and members with the wrong role receive a denial from the server for every restricted action.
- Sending one selected Codex or Claude Code handoff stores only that handoff and does not ingest unrelated chats.
- A GitHub connector records the external author but cannot use that author's project role to start or advance a card.
- Two identical external source IDs in different projects or connected accounts remain private, separate tasks; a caller cannot supply its own namespace to force a match.
- A product planning preview leaves the card parked and mandatory delivery Planning still runs after admission.
- A new card receives an evidence-backed triage recommendation within 30 seconds when dependencies are available.
- Every recommendation is computed from the same recorded snapshot of all non-archived backlog cards and active delivery work.
- Two related vague cards produce one grouped decision question rather than two interruptions.
- A clear, valuable, complete, non-colliding card reaches Ready without human action.
- A card with a material product, security, data, or production-proof ambiguity stays parked until the grouped decision is answered.
- Every Ready card has a complete readiness contract covering outcome, scope, constraints, proof, dependencies, likely files, priority, and production verification.
- A new autonomous card is atomically parked with triage pending and cannot race into Planning.
- Exact-source duplicates are parked and linked to one canonical task without deleting either record.
- Two simultaneous arrivals with the same normalized source identity produce one canonical executable task.
- Semantic duplicate, Not needed, and Low benefit recommendations show evidence and require an authorized engineer or project administrator's archive or merge decision.
- Every material triage change increments the project queue revision in the same transaction.
- Dragging a card between Parked and Ready changes eligibility and survives a server read-back.
- Dragging within Ready changes FIFO priority atomically; a stale concurrent drag cannot overwrite the winning order.
- Reordering from a filtered view preserves the canonical order of hidden cards.
- Dragging Ready to Planning starts immediately only when capacity, dependencies, and collisions permit it.
- Dragging active work to Parking pauses at a safe boundary and resumes the same branch, worktree, stage, and pull request.
- Dragging to Done, Verified, or across a mandatory gate is rejected without changing the card.
- Mouse and keyboard queue movement produce the same stored result.
- `Start recommended batch` excludes duplicates, weak or missing-information cards, unsatisfied dependencies, and predicted collisions.
- Self-dependencies and dependency cycles are rejected; a dependency is not satisfied before Verified.
- Archive atomically pauses inactive work; active work reaches a safe boundary first; archived cards cannot be admitted by any execution path.
- Archive and restore preserve the complete task record and return restored work to parked triage pending.
- Ten fixture tasks can occupy isolated non-production stages without sharing a branch or worktree.
- Two tasks that overlap a file or touch a protected hot file are serialized even when capacity remains.
- Two reviewed tasks release in order, never overlap merge or production promotion, and retain separate evidence.
- The second reviewed task refreshes from the first task's verified production main SHA and reruns Verify, Review, and required checks before merge.
- Improve cannot be skipped on an autonomous-delivery card.
- No mandatory lifecycle stage can be disabled by card settings, project settings, or runtime mode.
- Mandatory-stage capability is rechecked before every stage; losing it parks or blocks work without skipping ahead.
- A draft pull request exists before a card enters Verify.
- A failed Verify or Review result returns to Implementing and updates the same pull request.
- A merged pull request alone cannot move a card to Done or Verified.
- A successful release for the wrong SHA cannot move a card to Done.
- Done is reached only after exact-SHA live-production evidence.
- Verified is reached only after programmatic production checks pass for that production SHA.
- Verified cannot pass without an authorized affected-journey verifier selected during Planning.
- A failed or rolled-back deployment produces Blocked with accurate current-live evidence.
- Existing open pull-request cards are linked and classified without reimplementation.
- An imported open pull request reconstructs readiness, Planning, and Improve evidence against its exact head SHA, then continues through the remaining gates on the same pull request.
- Changing an imported pull request's head SHA invalidates and reruns its reconstructed Planning and Improve evidence.
- Every admitted card reaches Verified or an explicit Parked or Blocked state with its missing decision, failed dependency, or recovery action; no card silently stalls between stages.
- A crashed non-production stage is visibly Parked within 150 seconds of its last heartbeat; ambiguous external or release state is Blocked instead of retried.
- Ten blocked cards do not prevent a disjoint ready Backlog card from entering Planning.
- Review-loop exhaustion moves the task to Blocked without changing AI ownership.
- Anonymous and unauthorized callers cannot change policy, task stage, release configuration, or evidence.
- Autonomous-delivery enablement fails when branch protection requires an unavailable human approval or the configured identity would need admin bypass.

## 10. Test approach

State-machine tests cover every allowed and denied transition, including park, ready, safe pause, stale queue revision, illegal drag, archive, restore, dependency cycle, stale SHA, and rollback cases. Transaction tests race task creation and queue moves to prove the source-identity uniqueness and project queue-revision invariants. Deterministic DOM and state tests exercise filtered mouse-equivalent and keyboard queue movement, server rejection, persisted canonical order, grouped decision handling, and accessibility announcements without controlling a browser. Triage tests cover consistent whole-backlog snapshots, related-card effects, exact source identity, semantic suggestions, evidence requirements, self-resolved facts, grouped questions, readiness-contract completeness, stale recommendations, canonical links, unsupported value judgments, and authorized-source boundaries. Policy tests prove every mandatory stage stays enabled and admission fails closed when runtime configuration cannot execute the complete lifecycle. Coordinator tests run several disjoint tasks concurrently, serialize predicted overlaps, park observed overlaps before commit or push, keep blocked tasks out of execution capacity, and hold a single repository-and-environment release lease through verification or rollback. GitHub adapter contract tests fake checks, reviewed-head drift, latest-production branch refresh, merge conflicts, ambiguous timeouts, automatic workflow discovery, evidence-artifact validation, workflow polling, and rate limits.

Migration tests start from the current 46-card database and prove no card is resumed or reimplemented. Intake contract tests submit every source type and prove canonical shape, project-and-account-scoped source deduplication, server-owned namespaces, selected-chat privacy, submission-principal separation from source author, connector confinement, and exact-head stage reconstruction for an existing pull request. API tests exercise every role and prove project-policy enforcement and anonymous, cross-project, and unauthorized denial. Watchdog tests stop heartbeats and prove the 150-second Parked outcome, while ambiguous external state becomes Blocked without replay. Programmatic end-to-end tests use a synthetic repository and fake protected workflow to prove request through Verified. Kerry's existing CLI/API release journeys provide the final candidate and production proof. No browser is used.

## 11. Risks and tradeoffs

- Ten simultaneous agents can consume provider capacity quickly. Runtime limits remain fail-closed and visible.
- Long-lived worktrees consume disk. The existing retained-worktree monitor and explicit cleanup remain required.
- AI can misjudge business value. Not needed and Low benefit remain recommendations with evidence, not automatic deletion.
- Predicted file scopes can be wrong. Observed-file checks pause collisions before commit, push, or the next stage and force revalidation.
- Dragging is easy to do accidentally. The server rejects unsafe moves, and consequential archive or canonical merge actions require an explicit confirmation.
- Generic release automation is unsafe if card content can select commands. Release targets remain fixed authorized project configuration.
- GitHub or release API timeouts can make success ambiguous. Every retry reads external state first and uses stored identifiers.

## 12. Open questions

- None block task breakdown. Kerry IQ's automatic chain is `prepare-kerry-brain-image.yml` plus exact-SHA `kerry-brain-ci.yml`, then `queue-kerry-brain-production.yml`, then `deploy-kerry-brain.yml`. Implementation must use the repository's existing programmatic release proof instead of inventing another production path.

## 13. Out of scope

- Automatically resuming all 46 parked cards.
- Silently deleting or archiving cards based only on an AI recommendation.
- Removing GitHub branch protection or Kerry release controls.
- Running production releases in parallel.
- Browser-driven testing or manual approval gates.
- Giving card content or AI-generated text direct shell or infrastructure authority.
