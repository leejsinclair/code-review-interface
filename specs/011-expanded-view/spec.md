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
- **FR-003** Files MUST be grouped as Must (Critical), Should (Elevated), Could (Normal) and Skim (Low), each with its count and changed lines. Could and Skim MUST start closed when another group has files. The reviewer steps through what changed, Must, Must and Should, or everything, with the count viewed.
- **FR-004** A Critical file MUST show its matching test's change, or say that there is none.
- **FR-005** While files are unclassified the view MUST say so and MUST NOT offer "All viewed".
- **FR-006** Every write MUST carry the commit on screen, and be refused by the server when the head moved (II.4). When the head has moved the view MUST offer to load the new commits; refreshing MUST be possible at any time.
- **FR-007** Viewed marks MUST count only for the commit they were made on, here and in the Files view. After new commits, a file whose change is the same stays viewed in the open row.
- **FR-008** Approve MUST ask again in the cases of scenario 5, listing each. The safer choice MUST take the focus.
- **FR-009** Unfinished comments, replies, edits and messages MUST be kept in the tab until posted or cancelled, and MUST NOT be sent anywhere. A line comment written on another commit MUST NOT be placed on the current one by itself: the view shows it with its old line, to move or discard.
- **FR-010** A file whose content is not shown (binary, too large) MUST say why.
- **FR-011** Closing a row MUST return focus to it, or to the list when it has moved.

- **FR-012** When the reviewer has an earlier snapshot, the row MUST open on the files and lines that changed since, and say from which commit.
- **FR-013** Five or more files with exactly the same edit MUST be listed as one set that is read once. A file that differs from the set is raised to Should and says so.
- **FR-014** The file list MUST mark where more than 400 changed lines are reached, and offer to ask the author for a split when Must alone is longer.
- **FR-015** A line comment can be posted at once or added to the reviewer's own review. Added comments are sent by the click on Approve or Request changes that names how many, each as its own recorded comment, before the decision. If the platform refuses one, the rest and the decision MUST NOT be posted, and the view says how many were (II.4).
- **FR-016** The summary, a file's notes and answers MUST carry their Evidence or Inference label (III.1).
