# Feature Specification: Priority Tiers on Home

**Feature**: `009-priority-tiers`
**Created**: 2026-12-30
**Status**: Draft

**Input**: the agreed triage design (Urgent, Important, Information only) and its rules page. First slice of the redesigned workbench, for a technical lead or senior developer who reviews 100 or more pull requests a week.

## Decisions

- **Urgency is not risk.** A tier says when to look; the risk class says how hard to look. Both show on a row.
- **The waiting clock is about the pull request, not a person** (constitution VII.1, ADR 0004). It starts at the latest of: opening it, asking for a review, pushing, or the author replying. It pauses while someone else has the review, and stops once the reviewer has spoken and the author has to act. When the start cannot be read, the last activity stands in and the row says "No activity" instead of "Waited".
- **Working days** skip Saturday and Sunday in the reviewer's own time zone. Public holidays are not known. Two working days is 48 weekday hours.
- **Drafts and your own pull requests are never Urgent.** Nobody can finish them by reviewing.

## User scenario (P1)

A lead opens Home with 120 open pull requests. The few that need them now are at the top, each saying why. The rest are planned work or information.

1. **Given** a pull request that has waited two working days for a review, **when** Home loads, **then** it is in Urgent whatever its risk, below the ones blocking a release, a stacked change or a security fix.
2. **Given** a pull request the reviewer approved, or asked to change, with no commit since, **then** it is in Information only.
3. **Given** new commits after the reviewer's decision or last snapshot, **then** it returns to Urgent or Important.
4. **Given** more rows than a tier shows at first, **then** the tier says how many more there are and shows them on request. A filter shows every match.

## Requirements

- **FR-001** Home MUST put every loaded open pull request in exactly one tier and MUST state on the row each rule that placed it (IV.1).
- **FR-002** Rules run in this order; the first tier with a match wins.

| Tier | Rule | Applies when |
|---|---|---|
| Information only | `T-OTHERS` | It is a draft, the reviewer opened it, or the reviewer requested changes and no commit has followed |
| Information only | `T-APPROVED` | The reviewer approved it and nothing new has arrived |
| Urgent | `T-RELEASE` | It targets a release or hotfix branch |
| Urgent | `T-SECURITY` | It is labelled security or compliance |
| Urgent | `T-STACKED` | Another open pull request in the repository targets its branch, and it has been quiet for more than 5 days |
| Urgent | `T-REPLY` | A thread the reviewer wrote in has a reply, and the pull request has been quiet for more than 5 days |
| Urgent | `T-WAIT` | It has waited 2 working days or more for the reviewer, their team or nobody in particular |
| Important | `T-NEW` | New commits since the reviewer's last snapshot or decision |
| Important | `T-RISK` | Its highest known risk class is Critical or Elevated |
| Important | `T-SPEC` | An acceptance criterion has no test shown, by the last alignment run on this commit. It also keeps the pull request out of Quick approvals |
| Important | `T-UNKNOWN` | Its files are not classified yet, or nothing else matches |

- **FR-003** In Urgent, a pull request placed by `T-WAIT` alone comes after the others, longest wait first. Elsewhere the order is Critical, not classified, Elevated, Normal, Low, then longest wait.
- **FR-004** A change request whose commit the platform does not report, with or without a review session, MUST be Important with that gap stated, never Information only (V.1).
- **FR-005** When a platform reports no labels, Home MUST say that `T-SECURITY` cannot run (V.1).
- **FR-009** Each row MUST show what there is to read (files and changed lines in its Critical and Elevated files, against 400 lines), whom it is requested from or who has started, and how long it has waited. Home MUST count and filter by whom it is requested from and by repository.
- **FR-006** Urgent first shows 10 rows and Important 5. Information only starts closed. What the reviewer opened is remembered in the tab.
- **FR-007** The list grouped by issue MUST stay available, and the choice MUST be remembered in the tab.
- **FR-008** The list MUST NOT add a platform request per pull request. (`010-quick-approvals` reads more behind the list, never before it shows.)

## Added by later slices

Quick approvals (`010-quick-approvals`), the open row (`011-expanded-view`), and snooze, hand over, lowering and shortcuts (`012-queue-actions`).
