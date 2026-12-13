import sim,copy,math,itertools
D=sim.D
def scaled(mult):
    s=copy.deepcopy(D['setup_land'])
    for k,u in s.items():
        o=sim.R[k]['owner']
        if o in mult:
            for n in u: u[n]=max(1,round(u[n]*mult[o])) if u[n] else u[n]
    return s
for m in [dict(),dict(R=1.5,B=1.2,A=1.2),dict(R=2,B=1.3,A=1.3),dict(R=2,B=1.5,A=1.5),dict(R=2.5,B=1.5,A=1.5),dict(R=2,B=1.5,A=1.5,G=0.8,J=0.8)]:
    print(m,sim.run(scaled(m),300,seed=7))
