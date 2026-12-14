"""Verify OCI test candidates against the official, public GitHub repository."""
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.error
import urllib.request

REPOSITORY = 'ajie5419/Fulfillment-Tracker'
REMOTE = 'https://github.com/' + REPOSITORY + '.git'
API = 'https://api.github.com/repos/' + REPOSITORY
LOCAL = '/opt/fulfillment'
TRACKED = 'refs/fulfillment/fetched-main'
POLICY = Path('/etc/fulfillment/main-auto/first-merge')
# The caller's authenticated GitHub client and its credential helpers are unnecessary here.
GIT_ENV = {**os.environ, 'GIT_CONFIG_NOSYSTEM': '1','GIT_CONFIG_GLOBAL': '/dev/null',
           'GIT_TERMINAL_PROMPT': '0', 'GIT_ASKPASS': '/bin/false', 'LC_ALL':'C'}

class Waiting(Exception):
    def __init__(self, stage, delay=300):
        self.stage = stage
        self.delay = delay
        super().__init__(stage)

def oid(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-f]{40}', value):
        raise ValueError('invalid commit identity')
    return value

def git(*args, check=True):
    return subprocess.run(['git','-c','credential.helper=','-c','http.followRedirects=false',
                           '-C',LOCAL,*args], env=GIT_ENV, check=check, capture_output=True,
                          timeout=120, text=True)

def remote_tip():
    result = git('ls-remote','--refs','--exit-code',REMOTE,'refs/heads/main').stdout.split()
    if len(result)!=2 or result[1]!='refs/heads/main':
        raise Waiting('official_main_unavailable')
    return oid(result[0])

def is_ancestor(base, tip):
    rc=git('merge-base','--is-ancestor',oid(base),oid(tip),check=False).returncode
    if rc not in (0,1):
        raise Waiting('could_not_verify_history')
    return rc==0

def fetch_main():
    remote=remote_tip()
    ref=git('rev-parse','--verify','--quiet',TRACKED,check=False)
    old=oid(ref.stdout.strip()) if ref.returncode==0 else None
    if old==remote:
        return old
    # The fetch pins a GitHub main observation, it never writes the live checkout.
    git('fetch','--no-tags','--no-recurse-submodules',REMOTE,'refs/heads/main')
    fetched=oid(git('rev-parse','--verify','FETCH_HEAD^{commit}').stdout.strip())
    if old and not is_ancestor(old,fetched):
        raise Waiting('main_history_rewritten',1800)
    git('update-ref',TRACKED,fetched,old or '0'*40)
    return fetched

def candidate(installed,tip):
    first=oid(POLICY.read_text().strip())
    if not installed:
        if not is_ancestor(first,tip):
            raise Waiting('first_merge_not_on_main')
        return first
    installed=oid(installed)
    if installed==tip:
        return None
    if not is_ancestor(first,installed) or not is_ancestor(installed,tip):
        raise Waiting('main_history_rewritten',1800)
    commits=git('rev-list','--first-parent','--reverse',installed+'..'+tip).stdout.splitlines()
    if not commits:
        raise Waiting('main_history_unavailable')
    next_commit=oid(commits[0])
    first_parent=git('rev-parse',next_commit+'^1').stdout.strip()
    if first_parent!=installed:
        raise Waiting('main_history_changed',1800)
    # Prefer a later squash in a subsequent run to skipping an unreviewed direct push.
    return next_commit

def request(path):
    req=urllib.request.Request(API+path,headers={'Accept':'application/vnd.github+json',
        'X-GitHub-Api-Version':'2022-11-28','User-Agent':'Fulfillment-OCI-test-main'})
    try:
        with urllib.request.urlopen(req,timeout=20) as resp:
            if not resp.url.startswith(API+'/'):
                raise Waiting('unexpected_github_redirect')
            return json.load(resp)
    except urllib.error.HTTPError as exc:
        if exc.code in (403,429):
            import time
            reset = exc.headers.get('X-RateLimit-Reset','')
            delay = max(120, int(reset)-int(time.time())+8) if reset.isdigit() else 300
            raise Waiting('waiting_for_github_quota',min(3700,delay)) from None
        raise Waiting('github_api_unavailable') from None
    except (OSError,ValueError):
        raise Waiting('github_api_unavailable') from None

def required_checks(branch):
    protection=branch.get('protection') or {}
    status=protection.get('required_status_checks') or {}
    if not protection.get('enabled') or not status.get('checks'):
        raise Waiting('missing_main_required_checks')
    return [(entry['context'],entry.get('app_id')) for entry in status['checks']]

def passed(checks,sha,required):
    for name,app in required:
        matching=[item for item in checks if item['name']==name and item['head_sha']==sha
                  and (app in (None,-1) or item['app']['id']==app)]
        # GitHub can return multiple suites even with filter=latest (e.g. a
        # corrected PR title). Never let another app mask a failed check.
        if not matching:
            return False
        latest = {}
        for item in matching:
            # A queued run may not have a start time yet. Wait for it.
            if item.get('status') != 'completed' or not item.get('started_at'):
                return False
            source = (item.get('app') or {}).get('id')
            if not isinstance(source, int) or not isinstance(item.get('id'), int):
                return False
            started = datetime.fromisoformat(item['started_at'].replace('Z', '+00:00'))
            if started.tzinfo is None:
                return False
            # Finishing later does not make an older run the newest attempt.
            order = (started, item['id'])
            if source not in latest or order > latest[source][0]:
                latest[source] = (order, item.get('conclusion'))
        if any(result != 'success' for _, result in latest.values()):
            return False
    return True

def checks(sha):
    items=[]
    for page in range(1,11):
        result=request('/commits/'+oid(sha)+'/check-runs?filter=latest&per_page=100&page='+str(page))
        items.extend(result['check_runs'])
        if len(items)>=result['total_count']:
            return items
    raise Waiting('check_run_list_unavailable')

def verify(sha):
    sha=oid(sha)
    branch=request('/branches/main')
    required=required_checks(branch)
    related=request('/commits/'+sha+'/pulls?per_page=100')
    matches=[p for p in related if p['merged_at'] and p['merge_commit_sha']==sha
             and p['base']['ref']=='main' and p['base']['repo']['full_name']==REPOSITORY]
    if len(matches)!=1:
        raise Waiting('waiting_for_verified_main_merge',900)
    pr=matches[0]
    head=oid(pr['head']['sha'])
    if not passed(checks(head),head,required):
        raise Waiting('waiting_for_required_pr_checks')
    # These CI jobs also run on the merged tree. The title check runs only on the PR.
    on_main=[item for item in required if item[0] in ('Check','MySQL integration tests')]
    if on_main and not passed(checks(sha),sha,on_main):
        raise Waiting('waiting_for_merged_main_ci',120)
    return pr['number']
