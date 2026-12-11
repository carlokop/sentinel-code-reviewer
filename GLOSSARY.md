# Glossary

**Sentinel**
The self-hosted GitHub App that reviews pull requests when asked via an @mention.

**Command**
A line in a PR comment that starts with `@sentinel` followed by a review type, issued by an allowed user.

**Review type**
Either `code` or `security`. Each type has its own review history on a PR.

**Review**
A single Sentinel run over a range of commits, posted to the PR as a GitHub review with a verdict.

**Verdict**
Sentinel's own judgement of a review: `approved` or `changes`. Not a GitHub approval.

**Passing review**
The latest Sentinel review of a given type on a PR whose verdict is `approved`. Not related to a human "Approved" review on GitHub.

**Review range**
The commits a review covers: from the head of the latest passing review of the same type to the current head, or the whole PR (merge-base..head) when there is none or that head is no longer an ancestor.

**Marker**
The hidden HTML comment in a Sentinel review recording type, reviewed head SHA, base SHA and verdict. Only markers from Sentinel's own bot account count.

**Allowed user**
A GitHub login on the configured allowlist whose author association is owner, member or collaborator.

**Pass**
One Claude run within a review, executing a single skill (or the type's base prompt when the type has no skills). A review consists of one or more passes whose findings are merged.

**Skill**
A reviewer-supplied instruction set for a review type, optionally pinning its own model and effort.

**Model alias**
A short name (such as `opus_55`) that a command may use to select a model. Only aliases defined in the agent configuration are valid.

**Command override**
A model alias and/or effort given in a command. It beats the settings of skills and of the review type for every pass of that review.

**Fallback**
The alternative model and effort used when the type's default model hits a usage limit or refuses the task. Never used when the model was chosen by a command override.
