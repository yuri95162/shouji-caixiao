"""Exercise scheduler branches in a temporary directory with fake commands only."""
import os,subprocess,tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as root:
 d=Path(root)
 src=Path('backup.sh').read_text().replace('/backup',root)
 for case,wait in [('pg_dump',300),('pg_restore',300),('mv',300),('find',86400),('normal',86400)]:
  for exe,cmd in dict(pg_dump='echo demo > "$3"',pg_restore=':',mv='/bin/mv "$@"',find=':',sleep='echo "delay=$1"; exit 0').items():
   p=d/exe
   p.write_text('#!/bin/sh\n'+cmd+'\n'+('exit 1' if case==exe else 'exit 0'))
   p.chmod(0o700)
  # sleep exits the calling script, instead of beginning another iteration.
  text=src.replace('sleep 300','sleep 300; break').replace('sleep 86400','sleep 86400; break')
  out=subprocess.run(['sh','-c',text],capture_output=True,text=True,env={**os.environ,'PATH':root+':'+os.environ['PATH']},check=True,timeout=4)
  assert 'delay='+str(wait) in out.stdout and not list(d.glob('*.tmp')),case
print('Backup dump, validation, rename and cleanup failure delays OK')
