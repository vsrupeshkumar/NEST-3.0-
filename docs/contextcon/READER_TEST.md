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

## Results

| Reader | Writes software? | Case | Time | 1 | 2 | 3 | What they said |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |
