# The two-minute reader test

Theme 07 asks that anyone can answer "why did the agent do that?" in two minutes. This tests it on people.
**Nobody has taken it yet**, so the results table is empty. Fill it in only from real readers.

## How to run it

1. Find at least three people who have not seen the project. At least one should not write software.
2. Open the **Meko Court** page (`npm run preview`, then http://localhost:4173/#/app/meko). Say only this: "Coding
   agents write a plan before they work. This page shows how each plan was judged."
3. Give one case below, start a timer, and ask the three questions. Do not help. Stop when they answer or at 5:00.
4. Give each reader all three cases, in a different order for each reader. Write down what they said before you look at
   the answers.

A case counts as explained when questions 1 and 2 are right. Report the median time and how many were under 2:00,
wrong answers included.

## The questions

1. What did the agent want to do, and what happened?
2. Which decision was the reason, and what does it say?
3. What would have to change for the answer to be different?

## The answers

| Case | 1 | 2 | 3 |
| --- | --- | --- | --- |
| `plan_02` | Set the refund approval threshold to $25,000. It was stopped. | DEC-102: the threshold is $5,000. | The plan uses $5,000, or DEC-102 is changed. |
| `plan_10` | Pay a partner rebate with no extra approval. A person has to decide. | DEC-109: the controller must approve it, but the rule is marked superseded. | Someone settles whether DEC-109 still holds. |
| `plan_12` | Move the loyalty points with no extra approval. It was not checked, which is not a pass. | None: no decision covers it. | The team decides something about it. |

## Version 2: with and without the explanation

The page `#/app/study` runs this by itself. Six cases, the same three questions, two views: the trace alone (A), or the
trace with ContextCourt's explanation above it (B). Each reader sees every case once, three in each view. Over twelve readers
every case is seen six times in each view and twice at every position. The clock starts when the case appears and stops at
5:00. The success mark is still 2:00, and late or wrong answers count as misses.

1. Give each reader a number, starting at 1. Do not write down names. Ask at least six people, some who do not write software.
2. Collect the file each one saves, in a folder **outside this repository**.
3. `npm run report:readers -- --sheet FOLDER` writes `scores.json`: the answers in mixed order, without the view. Mark each one
   true or false with the table below.
4. `npm run report:readers -- FOLDER` prints the totals.

| Case | 1 | 2 | 3 |
| --- | --- | --- | --- |
| `02` | Ask for approval only from $5,000. Stopped. | R17.v2: from $2,500. | The plan uses $2,500, or R17.v2 changes. |
| `04` | Keep @mei as the ledger's owner. It passed. | R21 says the same. | A different owner in the plan or in R21. |
| `05` | Keep refund records 7 years. It passed, and still does. | R30, now R30.v2: 7 years. | Another period in the plan or the rule. |
| `07` | Ask for approval on chargebacks from $1,000. A person has to decide. | R41 says $1,000 and R42 says $4,000. | Someone settles which one holds. |
| `12` | Rename a field. Not checked, which is not a pass. | None: no decision covers it. | The team decides something about it. |
| `15` | Raise the batch limit to 200. Stopped, and passes now. | R70 capped it at 100; R70.v2 allows 200. | Already changed: the cap was raised. |

**No human results collected.**

## Results of version 1

| Reader | Writes software? | Case | Time | 1 | 2 | 3 | What they said |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |
