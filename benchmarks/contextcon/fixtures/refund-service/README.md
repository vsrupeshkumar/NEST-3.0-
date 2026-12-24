# A fictional refund service

One function, `needsSecondApproval`, and seven versions of it. Each version is a
separate patch to the same file. `contract/` holds what the policy asks for,
written by hand from the policy's words: a table of amounts and answers. It does
not import, or share any code with, the service or ContextCourt's own checks.

Nothing here comes from a real company, and no money moves.
