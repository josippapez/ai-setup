---
name: concise-pr-comments
description: 'Write short, human comments and messages for anything posted to other people: PR review comments and replies, PR descriptions, Azure DevOps, GitHub, or Jira work-item and issue comments, replies to issue reporters, and Discord, Teams or Slack messages drafted for the user to send.'
when_to_use: 'Triggers: "leave inline comments", "draft review comments", "post review comments", "reply on that thread", "comment on the ticket", "comment on the work item", "update the ADO comment", "make it short", "human like", "PR comments", "review this PR", "draft a reply to <name>", "draft the reply", "reply to them", "reply on the issue", "post it", "rewrite it", "Discord message", "Teams message", "Slack message". Use before the first draft of any text that will be posted or sent where other people will read it, especially when the user asks for concise or human-sounding comments.'
---

# Concise PR Comments

Use this skill when drafting or posting any comment that goes out to other people: PR review comments and replies, PR descriptions, Azure DevOps / GitHub / Jira work-item and issue comments, and Discord, Teams or Slack messages the user will send under their name. Load it before the first draft, not only before posting: the draft shown for approval is the text that goes out. The style below is distilled from the user's own review history, match it. What may appear in the comment at all is governed by the Outbound content section of the `concise-output` style.

## Style

Write like a senior dev dropping a quick note for a teammate, not like an automated policy engine.

- Verdict first, reasoning after. The first sentence says what's wrong or what you decided. Then one or two sentences of why. Stop there.
- Most comments are 1-3 sentences. A long comment is only justified when the evidence is the point (a traced code path, a compiled output, a reproduced failure), and even then it's plain paragraphs.
- One idea per comment. If there are genuinely two, open with "Two things here." and give each a sentence or two. Never three.
- Replies can be one word. "Done", "Fixed", "intended for now", "Good to know, didn't know that. Resolved". Don't dress up an acknowledgement.
- First person, plainly. "I'm not a fan of this, but I guess we don't have much choice here." "I think", "my best guess is", "I'll check". Uncertainty is a casual hedge, not corporate qualifier stacking.
- Own mistakes flat out: "You're right, my bad on both." Then correct the record and resolve.
- When the author should make the call, end on a direct question: "Which is it?", "Was dropping the central registry deliberate?", "Do we add those checks or not?"
- Evidence is `file.ts:123` and inline backticks. A fenced snippet only when the code itself is the argument.
- Use a "nit:" prefix for minor or optional stuff so the author knows it's not a blocker.
- Use the words the user already uses. Common dev terms ("sync", "update", "copy") beat idioms or plain-English stand-ins ("keep in step", "in lockstep"). Read the draft back as the user saying it to a colleague, and swap anything they wouldn't say.
- No em dashes. Use a comma, a period, or just split the sentence.

## Cut the opener and the closer

The comment is the finding and the ask. Nothing in front of it, nothing after it.

- No agreement opener beyond two words. When the reviewer found a real problem, "Good catch." is all the acknowledgement it needs; "Makes sense", "Fair point", or restating what they said is not. Then go straight to the part they don't already know.
- No thanks or praise opener in replies on issues or in chat. "Thanks, that settles it", "Nice find, and thanks for the measurements" and "Great, thanks for testing" all go. Start with the answer or the ask. "Good catch." is only for a reviewer who found a problem in your code.
- No preamble. "Heads up", "One thing worth a look before it ships", "Quick note on this".
- No trailing hedge. "Not a blocker if you've already ruled it out", "up to you", "either way works". `nit:` at the front already marks a comment optional, and anything stronger than a nit should not be walked back at the end.
- No selling the suggestion after you have made it. Once you have said what to do, drop the sentence about how much better things would be. The author can see that.
- No rhetorical comparison standing in for the fact. "so the portal ends up with two spinners side by side" is a picture; "`SpinnerIcon` is used in five other places here" is the fact. Give the fact.

Before:

```md
Makes sense, columns resizing on every page change is worse than a grid that stays put.

One thing worth a look before it ships: `columnSizingFeature` is already in the TanStack build we're on (9.2.4). It gives you `size`, `minSize` and `maxSize` on the column def, plus `column.getSize()` and a total width for the table. Same fixed-width result, except the numbers sit in fields the library types and every future table already understands, rather than a `meta.width` we own and have to document ourselves.

Not a blocker if you've already ruled it out, just that every column def in the repo is about to pick up whichever one we choose.
```

After:

```md
`columnSizingFeature` is already in the TanStack build we're on (9.2.4): `size`, `minSize` and `maxSize` on the column def, plus `column.getSize()` and a table total. Same fixed-width result as `meta.width`, but in fields the library types for us. Was it ruled out for a reason?
```

## Replying to a fix request

When a reviewer flags something and you fixed it, the reply is the cause and the fix, in one sentence where it fits. Name the one thing that was wrong and say it's fixed. Don't list what already matched, don't explain the investigation, and don't ask them to re-check.

Before:

```md
Good catch, you were right. The menu was asking for a 4px gap between items, but the shared dropdown wasn't a flex container, so the gap was ignored and the items sat flush. Fixed it in the shared component, so the row menus now have the 4px between items from Figma. Everything else on it (width, padding, item height, icon spacing) already matched. Should be good to eyeball again.
```

After:

```md
Good catch. The shared dropdown wasn't a flex container, so the 4px gap between items was ignored. Fixed now, so the menu matches Figma.
```

## AI tells to avoid

These are the patterns that make a comment read bot-written. If a draft has any of them, cut or rewrite:

- Inventory dumps: line-count deltas, exhaustive lists of everything that changed, "all test ids, aria wiring and handlers are unchanged". Say the one thing that matters.
- Filler transitions and softeners: "just flagging it", "worth noting", "fair enough, but", "One caveat:", "fine either way". If it's worth a comment, say it; if it's optional, "nit:" already says so.
- Three-part parallel constructions and colon-introduced clause lists mid-sentence.
- Headers, bold, or bullet lists inside an inline comment. Inline comments are prose.
- Self-summarizing marketing tone: "a clean, backwards-compatible API addition", "net -43 lines". Nobody narrates their own diff like that.
- Restating the obvious context back at the author before getting to the point.
- References the reader did not ask for: Figma node links, acceptance-criteria numbers, ticket ids the thread already carries, local paths, branch names. See Outbound content in the `concise-output` style.

## What never goes in posted text

- No commit hashes in review replies. Say what changed in prose. The PR already links its commits, and some hosts cannot edit a posted comment.
- No "Verified: ..." line or "I ran X and it passed" in a PR description or commit body. The hooks and CI already run the checks, and the claim goes stale. Report verification in chat.
- No AI attribution: no "Generated with Claude Code", co-author trailer, or session link.

## Examples

Real ones, good:

```md
Done. We are now displaying `user.userName` from who-am-i query since there's no separate first + last name fields
```

```md
I'm not a fan of these types of useEffect, but I guess we don't have much choice here.
```

```md
Needs a `try/finally` around this. If `activeStep.validation()` rejects, `setNextIsLoading(false)` never runs and the Next button spins forever.
```

```md
This one needs a rationale comment like every other pin in the block. It's also not mentioned in the PR description, and 8.5.18 is well past the last postcss advisory I know of, so it reads like a dedupe pin rather than a security fix. Which is it?
```

```md
Good catch. The shared dropdown wasn't a flex container, so the 4px gap between items was ignored. Fixed now, so the menu matches Figma.
```

```md
You're right, my bad on both. `_closed` never fires on an actual close, so it consistently means "user asked to close". Funnel's fine as is. Resolving.
```

Avoid:

```md
This appears to create a configuration drift risk and may mislead future maintainers. Please either add the rule metadata or document this as standalone CI validation.
```

```md
nit: icon size tweak rode along in this PR, fine either way, just flagging it for the changelog.
```

(The second one should just be: `nit: unrelated to this PR` or nothing at all.)
