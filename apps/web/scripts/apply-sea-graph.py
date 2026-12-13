"""Copies the sea graph written by build-sea.mjs (/tmp/seagraph.json) into the rulesets."""
import json,shutil
import os
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..','..'))
g=json.load(open(os.environ.get('GRAPH','/tmp/seagraph.json'))); A=json.load(open(os.path.join(ROOT,'apps/web/src/data/seaanchors.json')))
p=os.path.join(ROOT,'packages/engine/src/data/ironTide.json'); d=json.load(open(p))
d['sea_zones']=g['sea_zones']; d['sea_links']=g['sea_links']; d['sea_names']={k:A[k][2] for k in g['sea_zones']}
for r,c in g['coast'].items(): d['regions'][r]['coast']=c
for c in d['canals']:
    for a,b,i in g['canals']:
        if i==c['id']: c['link']=[a,b]
json.dump(d,open(p,'w')); shutil.copy(p,os.path.join(ROOT,'rules/ruleset-v0.json'))
