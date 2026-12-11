import json,random,sys,copy
D=json.load(open(__import__('os').path.join(__import__('os').path.dirname(__file__),'..','ruleset-v0.json')))
U=D['units'];R=D['regions']
ADJ0={k:set() for k in R}
for a,b in D['land_links']: ADJ0[a].add(b);ADJ0[b].add(a)
ADJ={k:sorted(v) for k,v in ADJ0.items()}
ORDER=sorted(D['factions'],key=lambda f:D['factions'][f]['order']); TEAM={f:D['factions'][f]['team'] for f in ORDER}
LAND=['infantry','artillery','tank']
def roll_battle(att,dfn,rng):
    att=dict(att);dfn=dict(dfn)
    def hp(u): return U[u]['hp']
    # expand to hp lists
    A=[[u,hp(u)] for u,n in att.items() for _ in range(n)]
    Dn=[[u,hp(u)] for u,n in dfn.items() for _ in range(n)]
    for _ in range(12):
        if not A or not Dn: break
        inf=sum(1 for u,_ in A if u=='infantry')
        art=sum(1 for u,_ in A if u=='artillery')
        ah=0;boost=min(inf,art)
        for u,_ in A:
            v=U[u]['atk']
            if u=='infantry' and boost>0: v+=2;boost-=1
            if rng.randint(1,10)<=v: ah+=1
        dh=sum(1 for u,_ in Dn if rng.randint(1,10)<=U[u]['def_'])
        def hit(L,n):
            L.sort(key=lambda x:U[x[0]]['cost'])
            for _ in range(n):
                if not L: break
                L[0][1]-=1
                if L[0][1]<=0: L.pop(0)
        hit(Dn,ah);hit(A,dh)
    return A,Dn
def cnt(L):
    d={}
    for u,_ in L: d[u]=d.get(u,0)+1
    return d
def play(setup,rng,maxr=16,abil=True):
    own={k:v['owner'] for k,v in R.items()}
    units={k:dict(setup[k]) for k in R}
    cred={f:0 for f in ORDER}
    hubs=[k for k,v in R.items() if v['hub']]
    for rd in range(maxr):
        for f in ORDER:
            inc=sum(R[k]['income'] for k in R if own[k]==f)
            cred[f]+=inc
            myhubs=[k for k in hubs if own[k]==f]
            # purchase: split between inf/art/tank
            mix=['infantry','infantry','artillery','tank','infantry','tank']
            cap={k:R[k]['income']+(2 if (abil and f=='A') else 0) for k in myhubs}
            i=0
            while myhubs and cred[f]>=3:
                u=mix[i%len(mix)];i+=1
                if U[u]['cost']>cred[f]: u='infantry'
                h=max(myhubs,key=lambda k:cap[k])
                if cap[h]<=0: break
                cap[h]-=1;cred[f]-=U[u]['cost'];units[h][u]=units[h].get(u,0)+1
            if abil and f=='R':
                for h in myhubs: units[h]['infantry']=units[h].get('infantry',0)+1
            # attacks
            for k in list(R):
                if own[k]!=f: continue
                mine=units[k]
                if not any(mine.get(u,0) for u in LAND): continue
                targets=[t for t in ADJ[k] if own[t]!=f and TEAM.get(own[t])!=TEAM[f]]
                if not targets: continue
                t=max(targets,key=lambda t:R[t]['income']+3*R[t]['vp']+3*R[t]['hub']-sum(units[t].values()))
                send={u:n for u,n in mine.items() if u in LAND}
                if send.get('infantry',0)>0 and len(send)==1 and sum(send.values())>1: send['infantry']-=0
                borderenemy=any(TEAM.get(own[x]) and TEAM[own[x]]!=TEAM[f] for x in ADJ[k])
                if borderenemy and send.get('infantry',0)>0: send['infantry']-=(send['infantry']+1)//2
                if (R[k]['hub'] or R[k]['vp']) and send.get('infantry',0)>0: send['infantry']-=1
                send={u:n for u,n in send.items() if n>0}
                if not send: continue
                # decide by quick MC
                wins=0
                for _ in range(15):
                    A,Dn=roll_battle(send,units[t],rng); wins+= (len(Dn)==0 and len(A)>0)
                if wins<12 and units[t]: continue
                A,Dn=roll_battle(send,units[t],rng)
                for u,n in send.items(): mine[u]-=n
                if len(Dn)==0 and A:
                    if R[t]['hub'] and own[t] in cred and own[t]!=f:
                        loot=cred[own[t]]//2;cred[own[t]]-=loot;cred[f]+=loot
                    own[t]=f;units[t]=cnt(A)
                else:
                    units[t]=cnt(Dn)
                    if A:
                        for u,n in cnt(A).items(): mine[u]=mine.get(u,0)+n
            vp={'Axis':0,'Allies':0}
            for k in R:
                if own[k] in TEAM and R[k]['vp']: vp[TEAM[own[k]]]+=R[k]['vp']
            for tm in vp:
                if tm==TEAM[f] and vp[tm]>=9: return tm,rd
    ic={'Axis':0,'Allies':0}
    for k in R:
        if own[k] in TEAM: ic[TEAM[own[k]]]+=R[k]['income']
    return ('Axis' if ic['Axis']>ic['Allies'] else 'Allies'),maxr
def run(setup,n=200,seed=1):
    rng=random.Random(seed);res={'Axis':0,'Allies':0};rounds=[]
    for _ in range(n):
        w,r=play(setup,rng);res[w]+=1;rounds.append(r)
    return res,sum(rounds)/len(rounds)
if __name__=='__main__':
    print(run(D['setup_land'],int(sys.argv[1]) if len(sys.argv)>1 else 100))
