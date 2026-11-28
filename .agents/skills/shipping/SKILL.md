---
name: shipping
description: Use before every commit, push or PR, and whenever you are about to say work is done or ready.
---

# Shipping

1. Run `vp run verify`; also `vp run e2e` if behaviour a user can see changed. Fix until green. Review never starts on red: a dumb error is cheaper to catch here.
2. Review the diff (`git diff origin/main...`) in a fresh subagent that gets only the diff and `AGENTS.md`. Ask for real bugs, rule breaks, and what can be deleted. Fix what holds up, then repeat step 1.
3. Commit, push, open or update the PR. Done means CI is green.
