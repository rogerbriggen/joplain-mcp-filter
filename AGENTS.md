# Instructions for agents

## README.md

- Read [README.md](README.md) before you start. Its section *Specification* says what this project has to do.
- Always update it. A change which makes a part of it wrong or incomplete is not finished until the README is right again, in the same pull request.
- If a request contradicts the specification, say so, and change the specification together with the code.

## Review before a task is finished

Every task needs a review by **Astra 6.3** with **medium** reasoning effort before it is finished:

```sh
codex review --uncommitted -c model=gpt-6.3-astra -c review_model=gpt-6.3-astra -c model_reasoning_effort=medium -c sandbox_mode=read-only
```

For changes which are committed already, use `--base main` instead of `--uncommitted`.

- **The reviewer does not run tests**, and does not build either. It only reads. If you are the reviewer, this is for you. Whoever wrote the change runs the
  tests before the review.
- Fix what the review finds, or say why it is not a problem. Review again after a fix which is more than trivial.
- If the review cannot run, the task is not finished. Say so instead of skipping it.

## Rules for the code

- **When in doubt, refuse.** A call goes to the MCP server of Joplin only through `run_tool` in `src/filter.blood`, after the tags of every note in it were
  checked. The one exception is `search` in `src/search.blood`, which checks the tags of every result before it returns it. Nothing else may call `call_tool` in
  `src/joplin.blood`.
- A new tool or argument needs an entry in `src/tools.blood` and a decision about which note it is about. If it is about none, it does not get in.
- Never write the token of Joplin, the one of `MCP_TOKEN` or the content of a note to a log, a test or a commit, and never a token to an error message. What Joplin itself answers
  to a call, also an error, goes to the client without the token: if the tags allow the client to read that note.
  As long as they are not checked, as in a search, or if the note only has `ai-update-only`, no text of Joplin goes to the client.
- The language is [Blood](https://github.com/anomalyco/blood), which changes a lot. Look things up with `blood guide` and `blood show --docs` instead of
  guessing.
- `blood check`, `blood lint` and `blood test` have to pass.
