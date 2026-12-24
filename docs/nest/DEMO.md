# A three-minute demo

For the video of the Build stage. Run `npm ci && npm run build && npm run preview` first and open http://localhost:4173/#/app/safety.

| Time | On screen                                                                             | Say                                                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 | The first example case, with its fields and its narrative                             | "Every standard check passes. The case says not serious. The reporter wrote: admitted to the medical ward."                                             |
| 0:25 | Run the swarm. Point at the quote, the challenger's reasons, and the drafted question | "Ten specialists each ask one question. A challenger throws out what was denied or long ago. What is left is quoted, and a person decides."             |
| 1:00 | **Check a whole file**, then **Use the example file**                                 | "This is what a safety database exports. The most urgent cases come first, with the day each is due if it is serious."                                  |
| 1:30 | Open a case and accept or reject a finding                                            | "Nothing is changed for you. You say what is a real error."                                                                                             |
| 1:50 | **Test the swarm on this file**                                                       | "How far can you trust it on your own file? It hides known mistakes in copies of these cases, counts how many it finds, and says how many may be left." |
| 2:20 | Open "come back in case after case"                                                   | "The same mistake in many cases is a form or a habit. Fix that once."                                                                                   |
| 2:35 | A terminal: `npm run -s contextcourt cases src/safety/data/example-cases.xml`         | "The same check runs from the command line, and other AI agents can call it as a tool."                                                                 |
| 2:50 | **How often it is right**                                                             | Read the table as it stands, the false alarms too.                                                                                                      |

Do not say that it was tested on company cases or by safety professionals: it was not. The example file holds made-up cases.
