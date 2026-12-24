"""Real review comments and real agent pull requests, out of AIDev.

AIDev v5 (hao-li/AIDev on Hugging Face, CC BY 4.0) holds pull requests opened by
coding agents on public GitHub repositories. This takes what the study needs and
nothing about who wrote it: no user name or e-mail address leaves this script.

  python3 -I extract.py comments <dir>    the people's review comments
  vite-node study.ts rules <dir>          which of them state a rule
  python3 -I extract.py prs <dir>         every agent pull request in those repositories
  vite-node study.ts score <dir>          the results

<dir> holds the parquet files of the pinned revision: pull_request, repository,
pr_review_comments, pr_commits and pr_commit_details (12 GB). Needs duckdb.
"""

import hashlib
import json
import sys

import duckdb

REVISION = "bca8e3b64560e12556e53cf36fef6e1c24303797"
step, root = sys.argv[1], sys.argv[2].rstrip("/")
db = duckdb.connect()
db.execute("set timezone='UTC'")
T = lambda name: f"'{root}/{name}.parquet'"


def half(repo):
    """Repositories are split once, by hash: one half to tune the reader on, one to hold out."""
    return "tune" if int(hashlib.sha256(repo.encode()).hexdigest(), 16) % 2 == 0 else "held"


if step == "comments":
    # A person's own words on someone else's pull request, short, with no code block in them.
    rows = db.execute(
        f"""select c.id, c.body, c.path, c.created_at, p.number, p.agent, r.full_name
        from {T('pr_review_comments')} c
        join {T('pull_request')} p
          on replace(replace(p.html_url, 'https://github.com/', 'https://api.github.com/repos/'), '/pull/', '/pulls/')
             = c.pull_request_url
        join {T('repository')} r on r.id = p.repo_id
        where c.user_type = 'User' and c.user not ilike '%bot%' and c.user not ilike '%copilot%'
          and c.user <> p.user and length(c.body) < 700 and c.body not like '%```%'
        order by c.created_at, c.id"""
    ).fetchall()
    keys = "id body path at number agent repo".split()
    out = [dict(zip(keys, r)) for r in rows]
    for c in out:
        c["half"] = half(c["repo"])
    json.dump(out, open(f"{root}/comments.json", "w"))
    print(len(out), "comments")

elif step == "prs":
    want = json.load(open(f"{root}/repos.json"))
    db.execute(
        f"""create temp table pr as select p.id, p.number, p.agent, p.title, p.created_at, p.merged_at, r.full_name, r.stars
        from {T('pull_request')} p join {T('repository')} r on r.id = p.repo_id
        where r.full_name in (select unnest(?))""",
        [sorted(want)],
    )
    # A merge from the main branch carries other people's changes, so it is not the agent's.
    db.execute(
        f"""create temp table merges as select distinct sha from {T('pr_commits')}
        where message ilike 'merge %' and pr_id in (select id from pr)"""
    )
    q = db.execute(
        f"""select pr.number, any_value(pr.full_name), any_value(pr.stars), any_value(pr.agent), any_value(pr.title),
          any_value(pr.created_at), any_value(pr.merged_at),
          list(struct_pack(path := d.filename, status := d.status,
            patch := case when pr.full_name in (select unnest(?)) then d.patch else '' end))
        from pr join {T('pr_commit_details')} d on d.pr_id = pr.id
        where d.filename is not null and d.sha not in (select sha from merges) group by pr.id, pr.number
        order by 2, 1""",
        [sorted(r for r, needs_lines in want.items() if needs_lines)],
    )
    keys, n = "number repo stars agent title at mergedAt files".split(), 0
    with open(f"{root}/prs.ndjson", "w") as f:
        while batch := q.fetchmany(300):
            for r in batch:
                f.write(json.dumps(dict(zip(keys, r))) + "\n")
                n += 1
    print(n, "pull requests")
