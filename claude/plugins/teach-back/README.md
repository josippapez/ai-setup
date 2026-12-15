# teach-back

Teaches you a task the agent worked on, so you can explain it to a reviewer without rereading the diff. It works before any code is written (an investigation or a plan) and after. You read a short lesson first, then take a quiz on it.

- **Teach me button.** Once a turn changes files, a Teach me button shows above the prompt. It counts the files changed since your last lesson and stays until you use it or press Later. The agent never starts a lesson by itself.
- **`/teach-back [focus]`** asks for a lesson now, optionally on one part of the work. **`/lessons`** opens past lessons.
- **The lesson.** It follows the order of a good investigation: how it works today, a list of what the task needs against what covers it now, how that differs, the idea and the steps that close the gap (planned, or done with the code that carries them), what's decided and still open, and what to take to the next task like it. Each part says why it was done this way instead of the alternative, and has an Ask about this button that puts a question in the prompt.
- **Visuals.** A part shows what it can instead of telling it: steps in order, a boxes-and-arrows diagram, before and after, or a table. The pane lays out the diagram itself as text, since Wings doesn't draw an `Svg`. A lesson with no visual, or with a part longer than 350 characters, is sent back to the agent.
- **The quiz.** Multiple choice on how it works today, what's missing, the idea, why, which step comes first, what happens if, and how you'd apply it to a similar task, plus one explain-it-back answer that Haiku grades against a rubric. Without a grade you mark it yourself against a good answer. Results list what you missed, with a retry.
- Lessons are kept across sessions (the last 30), grouped by project.

The `teach-back:lesson` skill tells the agent how to build the lesson from the code, the diff and the conversation. The mod registers the `lesson` tool that shows it.

Tests: `claude plugin test claude/plugins/teach-back`.
