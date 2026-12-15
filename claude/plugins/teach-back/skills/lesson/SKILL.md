---
name: lesson
description: Teach the person where things stand today, what has to change and the idea behind the change, not only the diff, as an interactive lesson and quiz in the Teach-back pane, so work they handed over (a ticket, a bug, an investigation, "just do it") doesn't leave them out of the loop. Works before any code is written and after. - Triggers: "teach me", "teach back", "teach it back", "quiz me", "test me on this", "what did you do and why", "help me understand what you changed", "teach me how this works now", "teach me what has to change", "I want to learn this change", "/teach-back", and the Teach-back "Teach me" button. Only when the person asks: never start a lesson on your own judgment. Not for a rundown, a cheat sheet or reminders for a call or meeting, even when they say "teach me": write that as plain text, where they ask for it. Use fundamentals:building-blocks instead for a plain text recap the person only wants to read.
---

# Teach-back

The goal: after the lesson, the person knows how it works today, what has to change and why, and the idea behind the change, well enough to explain it to a reviewer, a teammate or a client, and to work through the next task like it without you. They read a short lesson first, then answer a quiz that checks they got it.

The lesson follows the order a good investigation takes: **how it works today, the list of what's there, how that differs from what's needed, then the steps that close the gap.** It works at any point in the task:

- **Before any code** (an investigation, a plan): today is how it works now, and the steps are the plan.
- **After the work:** today is how it worked before the change, and the steps are what was done, with the code that carries them.

You deliver it by calling the `mcp__teach-back__lesson` tool, which opens it in the Teach-back pane. Never write the lesson or the questions in chat.

## 1. Gather what happened

Work from evidence, not memory of the session. Where the session didn't read something the lesson needs, read it now. Collect:

- **The ask and the target.** What was asked, in the ticket's own words if it is in the conversation. Then what done looks like: the design, the spec, the matrix, the acceptance criteria.
- **How it works today.** The parts involved and how they connect, as they are now (or were before the change). The business rule they follow today, as the business would say it.
- **The inventory.** Item by item, each thing the target needs, and what covers it today: the existing piece and where it lives or is enforced, or nothing.
- **The differences.** Per item: there, partly there (borrowed from something else, shared with another item, only in the UI) or missing. Also what today does that the target must stop: a fallback, a default that grants too much, existing users or data the change will hit.
- **The idea and the steps.** The approach in one sentence, without code, and the general technique it uses. Then the steps in order, each with the gap it closes, marked done or planned.
- **The decisions and open questions.** What was chosen against its rival and why. What is still undecided, and who decides it: the person, product, a teammate.
- **The code and the proof**, once there is work. On a feature branch, `git log --oneline <base>..HEAD` and `git diff <base>...HEAD`, where `<base>` is `git merge-base HEAD origin/<default branch>`; otherwise this session's commits plus the uncommitted diff. Read changed files where the diff alone doesn't explain them. Then the test or check that shows it works, and what is still unverified.

When the request names a focus (`/teach-back the retry logic`), teach only that.

## 2. Write the lesson: 5 to 8 sections

Each section is one thing the person needs to understand. Order them like this, merging or skipping a step only when it has nothing to say:

1. **How it works today.** The parts and how they connect, before any judgement. A `diagram` of today, or a `flow` when it is a path through steps.
2. **What's there today.** The inventory: what the target needs against what covers it now. A `table` with `Needed`, `Today` and `Gap`. With more than six items, group them (one row per area, "3 of 5 covered") and leave the detail to the next section.
3. **What's different.** The gaps that matter and the risks in what exists today. A `before-after` (today, after the change), or a `table` of gap and fix.
4. **The idea.** How the gap gets closed, in plain words, and the mental model behind it. No code, or a few lines of pseudocode at most. A `diagram` or a `flow`, with the new and changed parts marked.
5. **The steps.** In order, each with the gap it closes, done or planned. A `flow`. After the work, the pieces of code that carry the steps, one section per piece when there are several: here the diff comes in.
6. **Decided and still open.** What was decided and why, what is still open and who decides it, and after the work, the check that proves it and what is unverified. A `table`: `Question` and `Who decides`, or `Decision` and `Why`.
7. **Take it with you.** The general lesson: the pattern, when to reach for it, and when not to. What the person should do the same way on the next task like this.

When the task has two separate ideas, give each its own idea and steps, one after the other, so each idea sits next to its code.

For each section:

- `heading`: plain words, no jargon the person hasn't seen.
- `body`: markdown, 350 characters at most. One lead sentence that says the point, then at most three bullets of about a dozen words. Bold the one or two words that matter. The first time a project name or a technical term the person may not know comes up (an entity, a projection, a migration), say what it is in a few plain words. Never repeat in text what the visual already shows.
- `visual`: what the section shows instead of telling, see below.
- `why`: why it is done this way, 260 characters at most. Name the alternative that lost and the reason it lost. When the choice came from the ticket or a teammate, say whose call it was. Fill it on every section where a choice was made: it is the part a handed-over ticket loses. When nothing else was considered, leave it out rather than invent a rival.
- `files`: repo-relative paths, on the code sections and on the today sections that name where something lives.
- `code`: the smallest snippet that shows the idea, 25 lines at most, only on code sections, or for the idea's few lines of pseudocode. A diff hunk with `isDiff: true` when the before and after matter.
- Skip mechanics (renames, formatting, lockfiles, version bumps) unless they matter.

### Show it

The person learns from a picture faster than from a paragraph. Before you write a `body`, ask what the section would look like drawn, and write text only for what the drawing can't say. Most sections get a visual. Leave it out only where there is nothing to draw, and never draw decoration.

| The section says | Visual |
| --- | --- |
| How the parts connect today, a branch, a state machine, a fan-out | `diagram` |
| What the target needs against what covers it today | `table`: `Needed`, `Today`, `Gap` |
| What changes for someone: the gap, the rule, what a user sees | `before-after` |
| Steps in order: the plan, a request's path, a lifecycle with no branches | `flow` |
| Options and why they lost, open questions and who decides, the rule per status | `table` |
| The exact lines that carry the idea | `code`, not a visual |

- The today section nearly always wants a `diagram`, the inventory a `table`, the steps a `flow`.
- Use `mark` on the boxes and steps the change is about, so the eye goes there first: `new`, `changed`, `removed` (gone after the change) or `problem` (where it goes wrong today). Leave the rest unmarked.
- A `diagram` shows one state. Never mix today and after in one drawing: the change goes in a `before-after`, or in a diagram of its own in the idea section.
- Give a `diagram` two to eight boxes of one to four words, at most three side by side, and one to three words on the arrows that carry a condition or a message. The pane lays it out: give the boxes and arrows, never draw one in characters in the `body`.
- Keep a table cell to a few words, and to two columns where you can: the pane is narrow, and draws a three-column table as one card per row.
- A section has a visual or `code`, seldom both.

`summary` is two or three sentences for someone who wasn't there: how it works today, what has to change, and the result or the plan. `ask` is the one-line request.

## 3. Write the quiz: 4 to 7 questions

Tie each question to the section it checks with `section` (0-based), and leave it out on a question that covers the whole lesson. At most a third of the questions ask where something is in the code. Ask at least one **Today** and one **Gap** question. Mix these kinds:

- **Today** (`choice`): how it works now, or what already exists. "Which of these does the backend already check?"
- **Gap** (`choice`): what is missing, only partly there, or risky in what exists. "Why can't an admin give out the new roles yet?"
- **Idea** (`choice`): the approach and the mental model, asked without code.
- **Why** (`choice`): the decision against its rival. The wrong options are the alternatives that were really considered, never silly ones.
- **Order** (`choice`): which step has to come first, and what breaks if it doesn't.
- **Predict** (`choice`): "A request comes in with Z. What happens today, and what happens after the change?"
- **Transfer** (`choice`): a similar task the person might get next. "A ticket asks for Y. How does the same idea apply?" At least one.
- **Where** (`choice`): "Which part decides X?", only when finding it matters.
- **Explain it back** (`explain`): at least one, last. "Explain to a teammate how it works today, what has to change, and the steps to get there." Give `modelAnswer` (two to four sentences) and `rubric` (the two or three points a right answer must hit). A small model grades it against the rubric.

For a `choice`: three or four options, one right one (`answer` is its 0-based index), with the right one's position varied across questions. `explain` says why the right one is right and why the most tempting wrong one is wrong.

Every answer has to trace back to the conversation, the ticket or the code. No trivia (line numbers, exact variable names) unless the person will need it to find the code.

## 4. Deliver

Call `mcp__teach-back__lesson` with `title`, `ask`, `summary`, `sections` and `questions`. If it answers with problems, fix them and call it again. Then tell the person in one line that the lesson is open in the Teach-back pane.

When the person asks a follow-up from the pane ("About X from the teach-back lesson: ..."), answer in chat, grounded in the code.
