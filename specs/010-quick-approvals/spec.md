# Feature Specification: Quick Approvals

**Feature**: `010-quick-approvals`
**Created**: 2026-12-30
**Status**: Draft

**Input**: the agreed triage design's Quick approvals lane. Second slice of the redesigned workbench, after `009-priority-tiers`.

## Decisions

- **A lane, not a tier.** It sits between Urgent and Important and holds candidates for reduced review (II.3). It never says a pull request is fine.
- **The path rules run over the whole list**, on each pull request's diff as the platform serves it. The result is kept in memory per head commit, so a second visit reads only what changed.
- **A gap keeps a pull request out.** When its files, checks, open threads or change requests cannot be read, it stays in Important and the row says which (V.1).
- **"No rule matched" is not "low risk".** Such a pull request can be in the lane, but Approve stays off until the reviewer has opened a review of that commit.
- **Approving starts a review session.** II.4 needs an append-only record, and records belong to a session. The session stores the files that were approved. It starts no AI work; opening the review later does.
- **The server decides again on the click.** The list can be minutes old, so the head, checks, threads, change requests and rules are read again before anything is posted.
- **100 files at most.** A platform may cut a very long diff short without saying so.

## User scenario (P1)

A lead clears the small, mechanical pull requests first, one click each, without opening every one.

1. **Given** a lockfile-only pull request with passing checks, no open threads and no change request, **then** it is in Quick approvals with the rules that matched, and one click on Approve posts the reviewer's approval of the listed commit.
2. **Given** a file no rule matched, **then** Approve is off, the row says how many files, and it turns on once a review of that commit was opened.
3. **Given** a commit pushed after the list loaded, or a check that has since failed, **when** the reviewer clicks Approve, **then** nothing is posted and the row says why.
4. **Given** an approved row, **then** it keeps its place, offers Withdraw, and leaves only when the reviewer clears finished rows.

## Requirements

- **FR-001** (`T-QUICK`) A pull request MUST be in the lane only when no other tier claims it first (Urgent, then Information only) and all of these hold: every file was classified; none is Critical or Elevated; its checks passed; it has no open review thread; no reviewer is requesting changes; it has 100 files or fewer.
- **FR-002** A pull request with no checks MUST NOT be in the lane.
- **FR-003** (`T-NOT-QUICK`) An Important row that was classified but is not a quick approval MUST say what keeps it out.
- **FR-004** Each row MUST need its own click. There MUST NOT be a control that approves more than one.
- **FR-005** The approval MUST carry the listed head commit. The server MUST refuse it when the head moved or FR-001 no longer holds, posting nothing.
- **FR-006** After an approval, keyboard focus MUST NOT land on another approve control.
- **FR-007** The lane first shows 5 rows.
- **FR-008** Reading the list MUST NOT wait for the classification. While it runs, Home MUST say so; when it fails for a repository, Home MUST say that too.
- **FR-009** A session's class (rules, AI and overrides) wins over the list's when the session is at the listed commit.
- **FR-010** Checks, threads and change requests may be up to 5 minutes old on the list.

## What each platform can tell

| Platform | Checks | Open threads | Change requests |
|---|---|---|---|
| GitHub | Commit statuses and check runs | Review threads not resolved, by one fixed read-only query (constitution VIII.3, ADR 0004). When that query is refused, any review comment keeps the pull request out | Each reviewer's latest review |
| GitLab | The merge request's head pipeline | Discussions that can be resolved and are not | The reviewers list |
| Bitbucket Cloud | The head commit's build statuses | Inline comments not resolved, and open tasks | Participants |

## Added by later slices

Approving from the open row (`011-expanded-view`), and keys for the lane (`012-queue-actions`).
