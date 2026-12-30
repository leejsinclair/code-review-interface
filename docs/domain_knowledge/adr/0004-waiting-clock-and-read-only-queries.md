# 0004. A waiting clock for the reviewer's own queue, and read-only queries

**Status**: Accepted (2026-12-30). Amends the constitution to 4.0.0 and replaces the last sentence of ADR 0003, decision 3.

**Context.** The triage design was tested as a mockup and is what the workbench is built to. Two rules kept the build from matching it. VII.1 and ADR 0003 ruled out "time waiting on a person", so Home showed days without activity instead: a comment by anyone restarted it, and a pull request could wait for weeks without turning Urgent. VIII.3 was built as GET only, and GitHub reports whether a review thread is resolved only through GraphQL, which takes POST, so one resolved comment kept a pull request out of Quick approvals.

**Decision.**

1. **The clock is about the pull request.** It starts at the latest of: opening it, asking for a review, pushing, or the author replying. Weekends do not count. It is not counted against the reviewer while someone else has the review, or once the reviewer has spoken and the author has to act. It is worked out on each read, never stored, and never shown as the time a named person took.
2. **A read adapter may send one constant `query` document by POST.** The read layer refuses anything else, including a document with a mutation or more than one operation, and does not follow redirects. Values go in as variables, never into the text.

**Considered.**
- *Keep "quiet" days:* no rule change, but it does not do what was tested, and it hides the pull requests that keep getting comments and no review.
- *Loosen the GET-only layer:* one less function, but then every read could carry a body.

**Consequences.**
- One or two more requests per listed pull request, behind the list. They are kept for five minutes like the other signals.
- When the start cannot be read, Home falls back to the last activity and says so. That is never earlier than the real start, so nothing is called late too soon.
- GitHub has no event for an ordinary push, so its commits' dates stand in for it. A commit made days before it was pushed can start the clock early.
