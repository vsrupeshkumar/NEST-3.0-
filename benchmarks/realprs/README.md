# Real pull requests

Does a written rule, checked against the change itself, catch what maintainers have to say again? This measures it on pull
requests that coding agents really opened, not on text we wrote.

**Source.** [AIDev](https://huggingface.co/datasets/hao-li/AIDev) by Hao Li and others, CC BY 4.0, revision
`bca8e3b64560e12556e53cf36fef6e1c24303797`, up to 31 March 2026: pull requests by six coding agents on public GitHub
repositories. `cases.json` and `results.json` are derived from it: shortened, with user names left out. The projects named
did not use ContextCourt and do not endorse it.

## Method

1. Take the review comments people left on agent pull requests: 79,454.
2. Keep those that state a rule the checker can read by itself (`src/core/prCheck.ts`): 94, which make 76 distinct rules in 50
   repositories. It reads three kinds: leave a file alone, stay inside a folder, do not use a name. The Aspire rule on the page
   is not one of them: it comes from the project's instructions file.
3. Try each rule on every later agent pull request in the same repository.
4. As a label, look for a person objecting on a file the check named, by a fixed pattern (`OBJECTS` in `study.ts`).

Repositories were split in two by hash. The checker was tuned on one half; the other was opened after freezing it.

|                                         | Tuning half | Held-out half | Held-out, first opening          |
| --------------------------------------- | ----------- | ------------- | -------------------------------- |
| Rules                                   | 39          | 37            | 38                               |
| Checks                                  | 8,999       | 5,408         | 5,612                            |
| STOP                                    | 54          | 136           | 136                              |
| CLEAR                                   | 8,821       | 4,256         | 4,256                            |
| UNCHECKED                               | 124         | 1,016         | 1,220                            |
| STOP, and someone objected on that file | 9           | 38            | 42, by an older and looser label |
| Rule said again later, and stopped      | 4 of 4      | 8 of 8        | 8 of 8                           |
| Distinct pull requests stopped          | 49          | 104           |                                  |
| of those, with an objection             | 9           | 26            |                                  |

One thing was fixed after the first opening: "outside of this folder" was read as a folder called `this`. The frozen checker was
sha256 `b37d12eaa49c0578b7d7b884f401e4fae533355cca8d86e4adbef0eb740f778b`. The label was narrowed twice since; both times
the figures fell.

## What it does not show

- **It is not a precision figure.** 78 of the 104 held-out stops had no objection on file. Some slipped through review; some rules
  were about one place, or had been overtaken. Nobody has judged them one by one.
- **Coverage is small.** 94 of 79,454 comments. Everything else needs a person, or the plan check.
- An objection counts whatever its reason. On `microsoft/typespec` some were about something else.
- Example comments from every repository were seen before the split, so the held-out half is not blind.
- Files are the union of a pull request's commits. One stopped here may have taken the file out again before merging.
- Rules overlap in `microsoft/typespec`, which is why distinct pull requests are also given.
- Whether agents do better work with the check in place is not measured. These projects ran without it.

## The six cases on the page

| Case                                   | Rule                                                                                            | Later | Stopped | Objected |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- | ----: | ------: | -------: |
| `microsoft/aspire`                     | Do not update `*/api/*.cs`. Written in the agent's instructions file from 7 June 2025           | 1,029 |      32 |       18 |
| `microsoft/typespec`                   | Touch nothing outside `packages/http-client-csharp`                                             |   370 |      43 |       20 |
| `microsoft/vscode-pull-request-github` | Do not change `yarn.lock`                                                                       |   254 |      10 |        3 |
| `box/box-ui-elements`                  | `useIntl` instead of `injectIntl`                                                               |    17 |       1 |        0 |
| `tg123/sshpiper`                       | Do not touch `go.sum`                                                                           |    17 |       6 |        1 |
| `dotnet/runtime`                       | `PlatformSpecific` instead of `PlatformDetection.IsWindows`: about one test, and later reversed |   845 |      12 |        0 |

They were chosen to show different problems, the last one because the rule was wrong to keep.

## Run it

```bash
npm run demo:prs          # all 104 stopped pull requests of the six cases, on a stand-in for Meko
npx vitest run tests/unit/pr-check.test.ts
```

To measure again, download `pull_request`, `repository`, `pr_review_comments` and `pr_commit_details` (12 GB), run `extract.py`,
then `study.ts rules` and `study.ts score`.
