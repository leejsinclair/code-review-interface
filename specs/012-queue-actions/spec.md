# Feature Specification: Queue Actions

**Feature**: `012-queue-actions`
**Created**: 2026-12-30
**Status**: Draft

**Input**: the tested triage design's snooze, hand over, lowering, undo and keyboard shortcuts. Fourth slice of the redesigned workbench, after `011-expanded-view`.

## Decisions

- **The rules place, the reviewer can move.** A moved row keeps the rules' reasons, says it was moved, and always offers the way back.
- **New commits end a move.** What was put aside was that commit.
- **Moves are kept on this computer**, in the app's own store, because the workbench's address changes on every start. Nothing about them is sent to the platform. They are preferences, not history, so they are replaced and removed.
- **A hand over is a comment.** The platform has no request the other person can accept, so the row stays the reviewer's until that person starts.
- **Keys never write.** A key moves, opens or focuses. Posting is always a click, or Enter on a button that names it (II.4).

## Requirements

- **FR-001** (`T-SNOOZED`) A row can be snoozed until later today, tomorrow at 9:00, or the next commit. It MUST move to Information only and come back by itself at that time, or with any new commit.
- **FR-002** (`T-MANUAL`) An Urgent row or a quick approval can be lowered to Important, and an Important one to Information only. A quick approval that was lowered MUST be opened before it can be approved. A row waiting on someone else can be moved up to Important.
- **FR-003** Handing over or asking for a split MUST post one comment the reviewer has read and sent, naming someone. The row MUST keep its tier, say whom was asked, and offer to take it back. It says so until that person has started.
- **FR-004** Information only MUST group its rows as snoozed, approved by the reviewer, waiting on someone else, and moved here by the reviewer, each with its own way back.
- **FR-005** After each move or decision, Home MUST say what happened in one line with Undo, or with Withdraw after an approval. A move that could not be saved MUST be reported and not shown as made.
- **FR-006** The reviewer's decision MUST clear a move.
- **FR-007** Every key MUST be listed under Shortcuts, MUST do nothing while typing or with a modifier held, and MUST have a button that does the same.
- **FR-008** Going down past the last quick approval MUST stop on a line that says so, so a repeated key never runs on into work that needs reading.
