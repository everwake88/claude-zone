#!/usr/bin/env python3
"""Builds everwake-plugin.zip, the file to upload at https://platform.openai.com/plugins

    python3 build.py --site https://orders.everwake.tech --video https://…

Checks every limit OpenAI's form checks, so an upload isn't refused for a long title."""
import argparse, json, pathlib, sys, zipfile
here = pathlib.Path(__file__).parent
a = argparse.ArgumentParser(); a.add_argument('--site', required=True); a.add_argument('--video', default=''); a = a.parse_args()
site = a.site.rstrip('/')
if not site.startswith('https://'): sys.exit('The site address must start with https://')
p = json.loads((here / 'plugin' / 'plugin.json').read_text().replace('{{SITE}}', site))
m = json.loads((here / 'plugin' / 'mcp.json').read_text().replace('{{SITE}}', site))
x = p['extensions']['com.openai']; i, r, b = x['interface'], x['review'], x['publication']
if a.video: r['demo_recording_url'] = a.video
else: r.pop('demo_recording_url', None); print('No --video yet: add the walkthrough link in the form, or build again with it.')
bad = []
def most(name, text, n):
    if not text or len(text) > n: bad.append(f'{name}: {len(text)} characters, the most is {n}')
most('name', p['name'], 64); most('description', p['description'], 4000); most('displayName', i['displayName'], 30); most('shortDescription', i['shortDescription'], 30)
most('longDescription', i['longDescription'], 4000); most('developerName', i['developerName'], 80)
for k in ('websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL'): most(k, i[k], 1024)
if len(i['defaultPrompt']) > 3: bad.append('at most three starter prompts')
for t in i['defaultPrompt']: most('starter prompt', t, 128)
if len(p['keywords']) > 25: bad.append('at most 25 keywords')
if len(r['test_cases']['positive']) != 5 or len(r['test_cases']['negative']) != 3: bad.append('the review needs exactly five positive and three negative cases')
for k, t in b['translations'].items(): most(f'{k} subtitle', t['subtitle'], 30); most(f'{k} description', t['description'], 4000)
for k in ('logo', 'composerIcon'):
    if not (here / 'plugin' / i[k]).is_file(): bad.append(f'{k}: {i[k]} is missing')
if bad: sys.exit('Fix these first:\n  ' + '\n  '.join(bad))
out = here / 'everwake-plugin.zip'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('plugin.json', json.dumps(p, ensure_ascii=False, indent=2)); z.writestr('mcp.json', json.dumps(m, indent=2))
    for f in sorted((here / 'plugin' / 'assets').iterdir()): z.write(f, f'assets/{f.name}')
print(f'{out} is ready to upload.')
