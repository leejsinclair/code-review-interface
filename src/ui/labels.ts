// Stored-to-display label maps (contracts/ui.md "Display labels", spec Verbatim
// Constraints). Stored values never reach the screen directly; the UI looks them
// up here.
//
// The missing tracker-access reason is not defined here. Its text names the
// tracker platform, so it comes from the server (the tracker adapter) as the
// reason string on the issue row, and the UI shows that string as text.

import type { PullFacts, SpecRule } from '../contracts/http.ts';

export type ClaimLabel = 'evidence' | 'inference';
export type QuestionCategory = 'what' | 'why' | 'how' | 'whatif' | 'risk' | 'requirement';
export type CompletenessStatus = 'found' | 'missing' | 'stale';
export type Audience = 'technical' | 'business';
export type Intent = 'documented' | 'inferred';

/** Claim labels: Evidence, Inference (FR-016 to FR-018). */
export const CLAIM_LABELS: Readonly<Record<ClaimLabel, string>> = {
  evidence: 'Evidence',
  inference: 'Inference',
};

/** Question categories, in display order (FR-014). */
export const CATEGORY_LABELS: Readonly<Record<QuestionCategory, string>> = {
  what: 'What',
  why: 'Why',
  how: 'How',
  whatif: 'What-if',
  risk: 'Risk',
  requirement: 'Requirements',
};

export const CATEGORY_ORDER: readonly QuestionCategory[] = ['what', 'why', 'how', 'whatif', 'risk', 'requirement'];

/** Context completeness statuses are stored and displayed the same (FR-007). */
export const COMPLETENESS_STATUS_LABELS: Readonly<Record<CompletenessStatus, string>> = {
  found: 'found',
  missing: 'missing',
  stale: 'stale',
};

/** The heading of the audience choice (FR-048). */
export const ANSWER_FOR_LABEL = 'Answer for:';

/** Audience choices shown under "Answer for:"; Technical is the default (FR-048). */
export const AUDIENCE_LABELS: Readonly<Record<Audience, string>> = {
  technical: 'Technical',
  business: 'Business',
};

export const DEFAULT_AUDIENCE: Audience = 'technical';

/** Intent groups; documented claims are grouped apart from inferred ones (FR-017). */
export const INTENT_LABELS: Readonly<Record<Intent, string>> = {
  documented: 'Documented intent',
  inferred: 'Inferred intent',
};

export const INTENT_ORDER: readonly Intent[] = ['documented', 'inferred'];

/** Verbatim strings from the redesign contracts section 0. U+2212, U+2013 and U+2014 are written as the contract has them. */
export const ASK_FORM_LABELS = {
  question: 'Your question',
  category: 'Category',
  answerFor: 'Answer for',
} as const;

export const ACTION_LABELS = {
  askAboutPr: 'Ask about this PR',
  askAboutSelection: 'Ask about selection',
  startReview: 'Start review',
  resumeReview: 'Resume review',
  openFullPage: 'Open full page',
  newCommitsRefresh: 'New commits — Refresh',
} as const;

export const LIVE_BANNER_TEXT = 'Live updates paused — Reconnect';

/** Home empty state: `No open pull requests in <base folder>`. */
export const homeEmptyState = (baseFolder: string): string => `No open pull requests in ${baseFolder}`;

export const DASHBOARD_LABELS = {
  backToDashboard: 'Back to dashboard',
  rescan: 'Rescan',
  yourReviewSessions: 'Your review sessions',
  openPullRequests: 'Open pull requests',
  baseFolder: 'Base folder',
  noIssueKey: 'No issue key',
  hideApproved: 'Hide pull requests I approved',
  refreshing: 'Updating…',
  refreshFailed: 'The list could not be updated, so the last known pull requests are shown.',
} as const;

/** Home's priority tiers (specs/009-priority-tiers). */
export const TRIAGE_LABELS = {
  tier: { urgent: 'Urgent', quick: 'Quick approvals', important: 'Important', info: 'Information only' },
  headline: (n: number): string => (n === 0 ? 'Nothing needs you right now' : n === 1 ? '1 needs you now' : `${n} need you now`),
  subline: (quick: number, important: number, info: number): string => `${quick} quick ${quick === 1 ? 'approval' : 'approvals'}, ${important} to plan for, ${info} for information`,
  noMatch: { urgent: 'Nothing urgent matches the filter.', quick: 'No quick approval matches the filter.', important: 'Nothing important matches the filter.', info: 'Nothing here.' },
  columns: { need: 'To read', bar: 'Of 400 lines', asked: 'Requested from', waiting: 'Waiting', author: 'Author' },
  nothingFlagged: 'Nothing flagged',
  noRule: 'No rule matched',
  asked: { you: 'You', team: 'Nobody has started', started: 'Has started', nobody: 'Nobody', unknown: 'Not reported' },
  who: { all: 'Anyone', you: 'You', team: 'A team', other: 'With someone else' },
  repositories: 'Repositories',
  holdUp: (repository: string, number: number, others: number): string => `${repository} is stuck behind #${number}. ${others} more pull ${others === 1 ? 'request is' : 'requests are'} built on it.`,
  info: { snoozed: 'Snoozed', snoozedShort: 'snoozed', mine: 'Approved by you, waiting to merge', mineShort: 'approved by you', others: 'Waiting on someone else', othersShort: 'waiting on someone else', moved: 'Moved here by you', movedShort: 'moved by you' },
  weekends: 'Weekends don’t count.',
  empty: { urgent: 'Nothing is urgent right now.', quick: 'No pull request qualifies right now.', important: 'Nothing is waiting for your judgement.', info: 'Nothing here.' },
  arrange: 'Arrange by',
  byPriority: 'Priority',
  byIssue: 'Issue',
  notClassified: 'Not classified',
  late: 'Waited 2 working days or more',
  waitTitle: 'Working time since the review was asked for, or the author last pushed or replied.',
  quietTitle: 'Working time since the last activity. When it was handed over could not be read, or you have answered since.',
  labelsMissing: 'The platform reports no labels, so a pull request cannot be marked urgent for a security or compliance label.',
} as const;

/** The reviewer's own moves on Home (specs/012-queue-actions). None of them is a verdict. */
const TIER_NAME: Readonly<Record<string, string>> = TRIAGE_LABELS.tier;
export const MOVE_LABELS = {
  snooze: 'Snooze',
  snoozeUntil: 'Snooze until',
  hand: 'Hand over',
  lower: { urgent: 'Not urgent', quick: 'Needs a closer look', important: 'Information only' } as Readonly<Record<string, string>>,
  back: (tier: string): string => `Back to ${TIER_NAME[tier]}`,
  endSnooze: (tier: string): string => `End snooze, back to ${TIER_NAME[tier]}`,
  raise: 'Move to Important',
  askedFor: (who: string): string => `Asked ${who}`,
  notAccepted: 'Not accepted yet',
  toSplit: 'To split it',
  askedHand: (who: string): string => `You asked ${who} to take this review. It stays here, and counts as yours, until they start.`,
  askedSplit: (who: string): string => `You asked ${who} to split this. It stays here until you take it back or new commits arrive.`,
  takeBack: 'Take it back',
  handText: (reasons: string): string => `@name could you take this review? ${reasons}`,
  handHint: 'Replace “name” with the username of the person you are asking.',
  reviewing: (names: string): string => `${names} is already reviewing this.`,
  toast: {
    snoozed: (n: number, label: string): string => `Snoozed #${n} until ${label}.`,
    moved: (n: number, tier: string): string => `Moved #${n} to ${TIER_NAME[tier]}.`,
    back: (n: number, tier: string): string => `#${n} is back in ${TIER_NAME[tier]}.`,
    asked: (n: number, who: string, split: boolean): string => `Asked ${who} to ${split ? 'split' : 'review'} #${n}. It stays where it is until they do.`,
    tookBack: (n: number): string => `You took #${n} back. Your comment stays on the pull request.`,
    decided: (n: number, platformName: string, commit: string): string => `Posted your approval of #${n} on ${platformName} at ${commit.slice(0, 7)}.`,
    changes: (n: number, platformName: string): string => `Requested changes on #${n} on ${platformName}.`,
    withdrew: (n: number, platformName: string): string => `Withdrew your decision on #${n} on ${platformName}.`,
  },
  undo: 'Undo',
  notSaved: 'That could not be kept, so nothing moved.',
  notRead: 'What you snoozed or moved could not be read, so those pull requests are where the rules put them.',
  quickEnd: 'That was the last quick approval. The pull requests below need reading first.',
  shortcuts: 'Shortcuts',
} as const;

/** One key each, listed under Shortcuts. */
export const SHORTCUTS: readonly (readonly [string, string])[] = [
  ['J K', 'Move between pull requests'],
  ['Enter', 'Expand'],
  ['D', 'Start at the first must file'],
  ['N P', 'Next or previous file'],
  ['V', 'Mark viewed, go to next'],
  ['A', 'Go to Approve'],
  ['C', 'Comment on this file'],
  ['M', 'Comment on the pull request'],
  ['R', 'Request changes'],
  ['O', 'Change a file’s level'],
  ['F', 'Open full review'],
  ['H', 'Hand over'],
  ['S', 'Snooze'],
  ['L', 'Lower one tier'],
  ['U', 'Put a lowered one back'],
  ['Z', 'Undo'],
  ['I', 'Show information'],
  ['/', 'Filter'],
  ['?', 'Show or hide these'],
];

/** The quick approvals lane (specs/010-quick-approvals): candidates for reduced review, never a verdict. */
export const QUICK_LABELS = {
  note: 'No must or should files, checks passed. Open any that no rule matched before approving.',
  reading: 'Reading the files, checks and threads of the open pull requests…',
  failed: (repositories: readonly string[]): string => `Could not read the files, checks and threads of ${repositories.join(', ')}, so none of its pull requests is listed here.`,
  clear: (n: number): string => `Clear ${n} approved`,
  approveOn: (number: number, title: string, platformName: string): string => `Approve #${number} ${title} on ${platformName}`,
  withdrawOn: (number: number, platformName: string): string => `Withdraw your approval of #${number} on ${platformName}`,
} as const;

/** An open row on Home (specs/011-expanded-view). Counts and names what was read; never a verdict. */
export const EXPANDED_LABELS = {
  open: 'Open review',
  close: 'Close',
  fullReview: 'Open full review',
  level: { new: 'Changed', must: 'Must', should: 'Should', unknown: 'Not classified yet', could: 'Could', skim: 'Skim' },
  scope: { new: 'Changed since you looked', must: 'Must', flagged: 'Must and should', all: 'Everything' },
  find: (n: number): string => `Find one of ${n.toLocaleString('en')} files`,
  found: 'Found',
  pause: 'The next file goes past 400 lines. A good place to pause.',
  overLines: 'Must alone is over 400 lines.',
  overFiles: (n: number): string => `${n.toLocaleString('en')} files in one pull request.`,
  askSplit: 'Ask for a split',
  notMust: 'Not a must?',
  changeLevel: 'Change level',
  levelWhy: 'Why is this the wrong level?',
  levelKept: 'Kept with the file, so the rule can be fixed',
  levelNote: 'This file only. New commits to it run the rules again.',
  differs: 'raised because it differs from the files with the same edit',
  previous: 'Previous',
  next: 'Next',
  outside: 'Outside this selection',
  onlySince: 'Only what changed since you looked. Pick another tab for the whole diff.',
  notes: 'AI notes',
  noNotes: 'No notes for this file yet.',
  olderNotes: (commit: string): string => `Written for ${commit.slice(0, 7)}, an earlier commit.`,
  noSummary: 'The summary has not been generated yet.',
  whatBreaks: 'What could break because of the changes in this file?',
  asking: 'Reading the code to answer…',
  classifying: 'Its files are still being classified, so more of them may turn out to matter.',
  viewedNext: 'Mark viewed, go to next',
  viewed: 'Mark viewed',
  unview: 'Mark not viewed',
  allRead: 'All viewed',
  goOn: (n: number, level: string): string => `Continue with ${n} ${level} ${n === 1 ? 'file' : 'files'}`,
  allViewed: (comments: number): string => `All viewed, Approve now${comments === 0 ? '' : ` and send ${comments} ${comments === 1 ? 'comment' : 'comments'}`}`,
  lastOne: 'Last one in this selection',
  commentFile: 'Comment on this file',
  approve: (platformName: string, commit: string, comments: number): string => `Approve on ${platformName} at ${commit.slice(0, 7)}${comments === 0 ? '' : ` and send ${comments} ${comments === 1 ? 'comment' : 'comments'}`}`,
  requestChanges: 'Request changes',
  commentPull: 'Comment on the pull request',
  write: {
    changes: 'What needs to change',
    comment: 'Comment on the whole pull request',
    split: 'Ask the author to split it, as a comment from you',
    hand: 'Ask someone else to review, as a comment from you',
  },
  sendChanges: (platformName: string): string => `Request changes on ${platformName}`,
  sendComment: (platformName: string): string => `Post comment on ${platformName}`,
  changesWith: (n: number, fallback: string): string => `${n} ${n === 1 ? 'comment' : 'comments'} from your review will be sent with this. Leave the summary empty to send “${fallback}”`,
  changesAlone: 'Write a summary, or comment on a line first.',
  seeComments: 'See my comments on the lines.',
  notSent: (sent: number, all: number): string => `${sent} of ${all} comments were sent, then the platform refused one. Your decision was not posted.`,
  addToReview: 'Add to my review',
  postNow: 'Post now',
  inReview: 'You, in your review, not sent yet',
  removeFromReview: 'Delete',
  approveAnyway: 'Approve anyway',
  keepReading: 'Keep reading',
  goTo: (name: string): string => `Go to ${name}`,
  matchingTest: 'Matching test',
  noTest: 'No matching test',
  noTestNote: 'No test file changed here has this file’s name, so check how it was tested.',
  matchedByName: 'matched by file name.',
  commentOn: (line: number, side: 'head' | 'base'): string => `Comment on ${side === 'head' ? 'new' : 'old'} line ${line}`,
  oldDraft: (line: number, side: 'head' | 'base', commit: string): string => `Unfinished, written on ${side === 'head' ? 'new' : 'old'} line ${line} of ${commit.slice(0, 7)}. That line may be different now.`,
  moveDraft: 'Move to a line',
  movingDraft: 'Pick the line it belongs on now.',
  discardDraft: 'Discard',
  draftFileGone: (path: string): string => `${path} is no longer changed here.`,
  otherComments: (n: number): string => `${n} ${n === 1 ? 'comment is' : 'comments are'} not on a line shown here. The full review has them.`,
} as const;

/** What a path rule found, in a few words. A rule not listed shows its own id. */
const QUICK_RULES: Readonly<Record<string, string>> = {
  'R-LOCKFILE': 'lockfile',
  'R-GENERATED': 'generated files',
  'R-COMMENT-ONLY': 'comments or whitespace',
  'R-RENAME-ONLY': 'renames',
  'R-TEST': 'tests',
};
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Why a pull request is in the lane: what the rules found, then what the platform reported. */
export function quickReason(facts: PullFacts): string {
  const kinds = facts.rules.map((r) => QUICK_RULES[r.id] ?? r.id);
  const found = kinds.length === 0 ? '' : kinds.length === 1 ? kinds[0]! : `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}`;
  const named = found === '' ? '' : `${found[0]!.toUpperCase()}${found.slice(1)}${facts.unmatched === 0 ? ' only' : ''}. `;
  const unmatched = facts.unmatched === 0 ? '' : `No rule matched ${facts.unmatched === facts.files && facts.files === 1 ? 'its one file' : count(facts.unmatched, 'file', 'files')}. `;
  return `${named}${unmatched}Checks passed, no open threads.`;
}

/** The rule for a pull request the reviewer already approved: their own decision, never a verdict of this tool. */
export const TRIAGE_OWN_APPROVAL = { rule: 'T-APPROVED', text: 'You approved it and nothing new has arrived.', commitUnknown: 'You approved it. The platform cannot tell whether commits followed.' } as const;

export const PR_FLAG_LABELS = { approved: 'Approved', stale: 'Stale', newCommits: 'New commits' } as const;

/** Home's review queue lanes, most urgent first. */
export const QUEUE_LANE_LABELS = {
  'new-commits': 'New commits since your review',
  'in-progress': 'In progress',
  approved: 'Approved by you, waiting to merge',
} as const;

/** The short form used in the one-line summary above the lanes. */
export const QUEUE_SUMMARY_LABELS = { 'new-commits': 'with new commits', 'in-progress': 'in progress', approved: 'approved' } as const;

/** The external link to the pull request on its platform, e.g. "Open on <platform>". */
export const openOnPlatform = (platformName: string): string => `Open on ${platformName}`;

/** Accessible names for icon-only controls. Where a verbatim action label exists it is reused unchanged. */
export const ICON_LABELS = {
  showExplanation: 'Show explanation',
  hideExplanation: 'Hide explanation',
  showChangedFiles: 'Show changed files',
  hideChangedFiles: 'Hide changed files',
  whyThisClass: 'Why this class?',
  hideWhyThisClass: 'Hide why this class',
  retry: 'Retry',
  rescan: 'Rescan',
  openReadOnly: 'Open (read only)',
  notClassified: 'Risk not classified yet',
} as const;

export const REVIEW_NAV_LABELS = {
  overview: 'Overview',
  files: 'Files',
  questions: 'Questions',
  sources: 'Sources',
} as const;

export const ADVANCED_LIMITS_LABEL = 'Advanced limits';

export const REVIEW_FOCUS = { heading: 'Review focus' } as const;

/** Risk wording (specs/004-risk-review-focus/contracts/ui.md). The word "approved" appears nowhere here. */
export const RISK_LABELS = {
  class: { low: 'Low', normal: 'Normal', elevated: 'Elevated', critical: 'Critical' },
  mechanical: 'Mechanical (candidate for reduced review)',
  origin: { rule: 'Rule', ai: 'AI', override: 'Reviewer override', default: 'Default' },
  notFullyAnalysed: 'Not fully analysed',
  notAssessedLockfile: 'Not assessed by AI: lockfile',
  notAssessedGenerated: 'Not assessed by AI: generated file',
  aiInProgress: 'AI assessment in progress',
  aiMissing: 'AI assessment missing',
  aiIgnored: 'AI opinion ignored',
  aiDone: 'AI assessment complete',
  aiNoOpinion: 'The AI gave no opinion on this file.',
  overridden: 'Overridden',
} as const;

/** The review scope of the file list: how much of the pull request fits one careful review. Counts only. */
export const SCOPE_LABELS = {
  heading: 'Review scope',
  slider: 'Review scope: the lowest class to include',
  auto: 'Auto',
  autoTitle: 'Use the widest scope that fits the line budget',
  name: { critical: 'Critical only', elevated: 'Critical and Elevated', normal: 'Critical, Elevated and Normal', low: 'All classes' },
  outside: 'outside scope',
  notCounted: 'not counted',
  unclassified: 'Not yet classified',
  viewed: 'Viewed',
  progress: 'Viewed progress in the review scope',
} as const;

export const FILE_NAV_LABELS = {
  previous: '‹ Previous file',
  next: 'Next file ›',
  all: 'All changed files',
  noPrevious: 'No previous file',
  noNext: 'No further file',
} as const;

export const NEW_CAPABILITY_LABEL = '[NEW]';

/** Scope bar text: `Selected: <path> lines a–b (new side)`. */
export const scopeBarText = (path: string, start: number, end: number, side: 'new' | 'old'): string =>
  `Selected: ${path} lines ${start}–${end} (${side} side)`;

/** Badge texts and glyphs (contracts 4.4). */
export const BADGE_TEXT = {
  claim: CLAIM_LABELS,
  intent: INTENT_LABELS,
  completeness: COMPLETENESS_STATUS_LABELS,
  unresolved: 'Unresolved',
  olderHead: 'Older head',
  readOnly: 'Read-only',
} as const;

export const BADGE_GLYPHS = {
  claim: { evidence: '✓', inference: '≈' },
  intent: { documented: '✎', inferred: '≈' },
  completeness: { found: '✓', missing: '✕', stale: '⟳' },
  skipped: '⊘',
  unresolved: '?',
  olderHead: '⟲',
  readOnly: '🔒︎',
  prStatus: '●',
} as const;

/** Signing in to read, and the write access a review action asks for on first use (constitution X.11). */
export const SIGNIN_LABELS = {
  state: { 'signed-in': 'Signed in', 'signed-out': 'Not signed in', expired: 'Sign-in expired: sign in again' },
  why: 'You are asked to sign in because a platform refused a request or you have not signed in to it yet. Sign-in is read-only. You are asked for write access the first time you comment or approve.',
  readNeeds: (platformName: string): string => `The workbench needs your ${platformName} sign-in to read pull requests and issues.`,
  writeNeeds: (platformName: string, needs: string | undefined): string => `To post your own comments and decisions on ${platformName}, enter ${needs ?? 'a token with write access'}. It replaces the stored one.`,
  signIn: 'Sign in',
  allowWrite: 'Allow write access',
  writeDone: 'Write access is on. Try again.',
} as const;

/** Review-action labels (feature 005, contracts/ui.md). Buttons name the action; "Reject" is never shown. */
export const REVIEW_LABELS = {
  approve: 'Approve',
  announceApproved: 'Approved',
  requestChanges: 'Request changes',
  generalComment: 'General comment',
  postComment: 'Post comment',
  cancel: 'Cancel',
  withdraw: 'Withdraw',
  reply: 'Reply',
  edit: 'Edit',
  deleteComment: 'Delete comment',
  deletedComment: 'This comment was deleted',
  messageNotPosted: 'Your decision was recorded, but your message was not posted.',
  panelHeading: 'Your review',
  panelNote: 'This is your own decision on the platform. It is not the readiness of the pull request.',
  messageLabel: 'Message',
  noDecision: 'You have made no decision yet.',
  outOfDate: 'This pull request has new commits since you opened it. Reload to review the latest head. Nothing was posted.',
  outdated: 'Outdated',
  staleDecision: 'made on an earlier commit',
} as const;

/** The reviewer's OWN recorded decision on the platform, never a verdict of this tool (constitution II.2). */
const OWN_DECISION = { approved: 'You approved', changes_requested: 'You requested changes' } as const;
export const decisionText = (kind: 'approved' | 'changes_requested', commit: string, when: string): string =>
  `${OWN_DECISION[kind]} on ${commit.slice(0, 8)}, ${when}`;

/** Spec-context labels (feature 006, contracts/ui.md). Every assessment statement is "Inferred"; nothing here is "verified" or "approved". */
export const SPEC_LABELS = {
  heading: 'Specification',
  completenessSpecification: 'Specification',
  completenessTdd: 'TDD evidence',
  implementedAndTested: 'Implementation and test identified',
  implemented: 'Implementation identified',
  requiresVerification: 'Requires verification',
  notFound: 'Not found',
  inferred: 'Inferred',
  testShown: 'Test shown',
  noTestShown: 'No test shown',
  noEvidence: 'No evidence available',
  verdictSufficient: 'Testing looks sufficient',
  verdictIncomplete: 'Testing looks incomplete',
  verdictCannotJudge: 'Testing cannot be judged',
  uncovered: 'Criteria with no test shown',
  mismatched: 'Tests that may not test the right thing',
  unrequested: 'Implemented but not requested',
  unimplemented: 'Requested but not implemented',
  noDeviations: 'No deviations were found.',
  citationUnverified: 'Source not found in the stored text',
  gapNoSpec: 'No specification was found',
  gapNoKey: 'No key was found to search with',
  gapSourceUnreadable: 'Could not read the specification source',
  stale: 'Stale',
  readInFull: 'Read in full',
  viewPreview: 'Preview',
  viewRaw: 'Raw Markdown',
  retry: 'Retry assessment',
  loadFailed: 'Could not load the specification context.',
} as const;

/** Plain-language text for each rule that chose a specification when several matched. */
export const SPEC_RULE_LABELS: Readonly<Record<SpecRule, string>> = {
  'own-repository-first': 'own repository first',
  'matching-branch-over-develop': 'matching branch over base branch',
  'most-recent-commit': 'most recent commit',
  'only-candidate': 'only match',
} as const;

/** `<branch>` also has a copy: another branch holds a copy of the chosen specification. */
export const alsoHasCopy = (branch: string): string => `${branch} also has a copy`;
