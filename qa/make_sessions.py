#!/usr/bin/env python3 -I
"""QA only: create app.sessions rows (the application's real session model) for the QA users and write the random tokens to
qa/.tokens.json (gitignored, mode 600). Tokens are never printed."""
import json, os, secrets, subprocess
PSQL=["psql","-h","127.0.0.1","-p","54322","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-q","-t","-A"]
env=dict(os.environ, PGPASSWORD="postgres")
def sql(q): return subprocess.run(PSQL+["-c",q],env=env,capture_output=True,text=True,check=True).stdout.strip()
users=[r.split("|") for r in sql("select id,name from app.users order by id").splitlines()]
tok={}
for uid,name in users:
    t=secrets.token_urlsafe(32); tok[name]=t
    sql(f"insert into app.sessions(user_id,token,expires_at) values ({uid},'{t}', now()+interval '8 hours')")
# an already-expired session for teacher1 (expired-session tests)
uid=[u for u,n in users if n=="qa.teacher1"][0]; t=secrets.token_urlsafe(32); tok["expired.teacher1"]=t
sql(f"insert into app.sessions(user_id,token,issued_at,expires_at) values ({uid},'{t}', now()-interval '2 days', now()-interval '1 day')")
p="qa/.tokens.json"; open(p,"w").write(json.dumps(tok)); os.chmod(p,0o600); print("sessions:",len(tok))
