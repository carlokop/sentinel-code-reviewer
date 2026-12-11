# One Claude run (pass) per skill, merged into one review

Skills must be able to pin their own model and effort, which is impossible if all skills share one run. So each skill is its own pass; findings are merged into a single GitHub review and the verdict is `changes` if any pass says so. Cost: every pass re-reads the diff, so one review uses more subscription capacity than a single run would.

A command override (model/effort in the command) applies to all passes and beats skill settings, because the user chose it explicitly.
