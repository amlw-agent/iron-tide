import { newGame, apply, botAction, RULES, powerTeam, incomeOf, POWERS } from "@game/engine";
export async function main(seed: number, maxR: number) {
  let s = newGame(seed, { research: false });
  console.log("start", POWERS.map(p => `${p} inc ${incomeOf(s,p)} land ${s.units.filter(u=>u.owner===p&&RULES.units[u.type].dom==="land").reduce((n,u)=>n+RULES.units[u.type].cost,0)} air ${s.units.filter(u=>u.owner===p&&RULES.units[u.type].dom==="air").reduce((n,u)=>n+RULES.units[u.type].cost,0)} sea ${s.units.filter(u=>u.owner===p&&RULES.units[u.type].dom==="sea").reduce((n,u)=>n+RULES.units[u.type].cost,0)}`));
  let n = 0;
  while (!s.winner && s.round <= maxR && n++ < 20000) {
    const a = botAction(s), p = s.active, before = s.owners;
    s = apply(s, a); s.diary=[]; s.log=[];
    for (const [k,o] of Object.entries(s.owners)) if (o!==before[k] && (RULES.regions[k]!.vp>0 || RULES.regions[k]!.income>=4)) console.log(`r${s.round} ${p}: ${k} ${before[k]}->${o}`);
    if (a.type==="fight" && s.lastReport && s.lastReport.outcome!=="ongoing" && s.lastReport.start) {
      const r=s.lastReport; const cnt=(u:any[])=>Object.entries(u.reduce((m,x)=>(m[x.owner+x.type.slice(0,3)]=(m[x.owner+x.type.slice(0,3)]??0)+1,m),{} as any)).map(([k,v])=>k+v).join(" ");
      if (p==="A"||p==="B"||p==="R") console.log(`   r${s.round} ${p} battle ${r.loc} ${r.outcome} [${cnt(r.start.att)}] vs [${cnt(r.start.def)}]`);
    }
    if (s.active !== p && (s.round===3||s.round===8) ) {
      const where: any = {}; for (const u of s.units) if (u.owner===p) where[u.loc]=(where[u.loc]??0)+1;
      console.log(`r${s.round} end ${p} cr ${s.credits[p]} inc ${incomeOf(s,p)} units`, Object.entries(where).sort((a:any,b:any)=>b[1]-a[1]).slice(0,10).map(([k,v])=>k+":"+v).join(" "));
    }
  }
  console.log("winner", s.winner, s.winReason, s.round);
}
