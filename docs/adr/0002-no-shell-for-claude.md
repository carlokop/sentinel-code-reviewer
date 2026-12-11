# Claude gets only Read, Grep and Glob; the service prepares the diff

Even read-only git commands can write files (`git diff --output=<file>`), and PR content is untrusted input. So Claude runs with only Read, Grep and Glob (plus `--restricted`), and the service writes the diff, commit list and changed-file list as files next to the checkout. If a skill later needs `git log` or `git blame`, we add the specific capability then.
