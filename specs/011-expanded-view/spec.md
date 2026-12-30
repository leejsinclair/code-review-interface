# Feature Specification: Expanded View on Home

**Feature**: `011-expanded-view`
**Created**: 2026-12-30
**Status**: Draft

**Input**: the agreed triage design's expanded view. Third slice of the redesigned workbench, after `010-quick-approvals`. It is the first of the three fixes the UX review ranked highest: comment, request changes and correct a class without leaving the list.

## Decisions

- **Opening a row is starting a review.** It uses the same session, snapshot, classes and AI work as the full review, so both show one state and one record.
- **One row is open at a time.** Unfinished text is kept in the tab, so opening another row loses nothing.
- **An open row does not move.** Its tier and place are held until it is closed, whatever is classified, decided or refreshed meanwhile.
- **Reading order is the class.** Critical is "Must read", Elevated is "Should read", and the rest starts closed. The class word is always shown too.
- **Viewing is not deciding.** Marking the last flagged file viewed offers Approve; it never approves. Viewed files are counted per commit, so a new commit starts again.
- **Approve asks again when something was not read.** It names what, and the reviewer can still go on. The full review keeps its single click (feature 005).
- **Tests are matched by file name only**, and the view says so. A name such as `index` must also share its folder's name.

## User scenario (P1)

A lead opens an Important pull request in the list, reads the files that matter with their tests beside them, and finishes it there.

1. **Given** a row, **when** the reviewer clicks Open review, **then** it opens in place on the first Critical file, with the reasons for its class, its diff and its matching test, or a plain statement that no changed test has its name.
2. **Given** an open row, **then** the reviewer can comment on a line, comment on the pull request, request changes, approve, withdraw, or correct a file's class, each with one click that posts.
3. **Given** a wrongly Critical file, **when** its class is lowered, **then** it moves to its new group at once and the record is the one the full review shows.
4. **Given** every Critical and Elevated file is viewed, **then** the button reads "All viewed, Approve now", and only that click approves.
5. **Given** an unread Critical file, no flagged file read, files still being classified, or unfinished text, **when** the reviewer clicks Approve, **then** nothing is posted and the view names it, with Approve anyway beside it.
6. **Given** a decision, **then** the row says so where it is, and moves only when it is closed.

## Requirements

- **FR-001** Every row in the priority tiers MUST open in place. The full review MUST be one click away from the open row.
- **FR-002** An open row MUST keep its tier and place, and MUST stay visible when a filter no longer matches it.
- **FR-003** Files MUST be grouped as Must read (Critical), Should read (Elevated) and The rest, each with its count, viewed count and changed lines. The rest MUST start closed when another group has files.
- **FR-004** A Critical file MUST show its matching test's change, or say that there is none.
- **FR-005** While files are unclassified the view MUST say so and MUST NOT offer "All viewed".
- **FR-006** Every write MUST carry the commit on screen, and be refused by the server when the head moved (II.4). When the head has moved the view MUST offer to load the new commits; refreshing MUST be possible at any time.
- **FR-007** Viewed marks MUST count only for the commit they were made on, here and in the Files view.
- **FR-008** Approve MUST ask again in the cases of scenario 5, listing each. The safer choice MUST take the focus.
- **FR-009** Unfinished comments, replies, edits and messages MUST be kept in the tab until posted or cancelled, and MUST NOT be sent anywhere. A line comment written on another commit MUST NOT be placed on the current one by itself: the view shows it with its old line, to move or discard.
- **FR-010** A file whose content is not shown (binary, too large) MUST say why.
- **FR-011** Closing a row MUST return focus to it, or to the list when it has moved.

## Not in this slice

Opening a re-review on what changed since the last look, grouping repeated edits in very large pull requests, suggesting where to pause or split, keyboard shortcuts, snooze and hand over, and a comment on a whole file (the platforms' line comments are used).
