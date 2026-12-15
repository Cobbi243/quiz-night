// node --test tests/regression.cjs. No network or user data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const logic = source.slice(source.indexOf('// ============== CONFIG CHECK'), source.indexOf('\ninit();'));
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
const clone = structuredClone;
const fixture = () => ({
  users: {
    a: {profile:{games:17,wins:5,correct:90,wrong:13,totalScore:5000,bestScore:2100,
      achievements:{first_game:100,legacy:123},extra:{old:true},finalWins:2,finalsPlayed:4},
      history:{old:{score:42}},packs:{mine:{name:'kept'}}},
    h: {hostProfile:{gamesHosted:8,questionsAsked:99,achievements:{legacy:7}},hostHistory:{old:{players:2}}}
  },
  leaderboard:{a:{games:17,wins:5,bestScore:2100,correct:90,wrong:13,extra:true},
    b:{wins:6,bestScore:1000,games:20},c:{wins:7,bestScore:100,games:9}},rooms:{}
});
function database(){
  const data=fixture(), failures=new Set(), writes=[];
  const read=p=>p.split('/').reduce((o,k)=>o?.[k],data)??null;
  const snapshot=p=>{const v=clone(read(p));return {exists:()=>v!=null,val:()=>clone(v)}};
  const put=(p,v)=>{
    let obj=data;
    const keys=p.split('/'), end=keys.pop();
    for(const k of keys) obj=obj[k]??={};
    if(v==null) delete obj[end]; else obj[end]=clone(v);
  };
  let queue=Promise.resolve();
  const navigator={locks:{request:(_key,fn)=>queue=queue.catch(()=>{}).then(fn)}};
  const api={navigator,window:{},document:{},console:{log(){},warn(){},error(){}},
    ref:(_,p)=>p,child:(p,k)=>p+'/'+k,
    get:async p=>{if(failures.has(p))throw Error('read');return snapshot(p)},
    remove:async p=>put(p,null),
    update:async(p,patch)=>{
      if(failures.has(p))throw Error('denied');
      writes.push([p,clone(patch)]);
      for(const [key,v] of Object.entries(patch))put(p+'/'+key,v);
    },
    runTransaction:async(p,fn)=>{
      const initial=clone(read(p));
      let next=fn(clone(initial));
      await Promise.resolve();
      if(next!==undefined && JSON.stringify(initial)!==JSON.stringify(read(p))) next=fn(clone(read(p)));
      if(next!==undefined)put(p,next);
      return {committed:next!==undefined,snapshot:snapshot(p)};
    }
  };
  return {api,data,failures,writes};
}
async function client(d,id){
  const api={...d.api,globalThis:{navigator:d.api.navigator}};
  const run=new AsyncFunction(...Object.keys(api),logic + `
    db={}; render=()=>{}; attachRoomListener=()=>{};
    serverNow=()=>state.now;
    return {state,saveGameResult,loadLeaderboard,loadMyProfile,loadMyHostProfile,publishRanking,
      doHostCreate,doJoin,startGame,parseTextToPack,pickCell,buzz,judge,backToBoard,timeoutBuzzPhase,
      startFinalRound,submitFinalBid,startFinalAnswerPhase,submitFinalAnswer,goFinalReveal,judgeFinalPlayer,
      finalizeFinal,playAgain,undoScoreLog,phaseWrite,submitDDBid,openBuzz,openBuzzAfterCountdown,
      reserveRoom,setCodes:arr=>{genCode=()=>arr.shift()},validatePack,hasAttempted};
  `);
  const c=await run(...Object.values(api));
  Object.assign(c.state,{myId:id,isHost:id==='h',now:1000000,code:'ABCD',hostNameInput:'Host',
    joinCodeInput:'ABCD',joinNameInput:id,joinAvatar:'A'});
  c.sync=()=>{c.state.room=clone(d.data.rooms.ABCD)};
  return c;
}
const results={hostId:'h',gameId:'ABCD-1',status:'results',
  players:{a:{id:'a',score:300,name:'Alex',avatar:'A',teamId:1},h:{id:'h'},b:{id:'b',teamId:2}},
  teamModeConfig:true,teamCountConfig:2,teamScores:{1:500,2:100},gameStats:{a:{correct:3,wrong:1}},
  finalBids:{t1:{bidSubmitted:true}},finalJudgement:{t1:'correct'},usedCells:{'0-0':true}};
test('3.10 profile, ranking, history and simultaneous result tabs',async()=>{
  const d=database(),a=await client(d,'a'),other=await client(d,'a');
  a.state.room=other.state.room=clone(results);
  const before=clone(d.data), u=d.data.users.a;
  assert.deepEqual(await a.loadMyProfile(),before.users.a.profile);
  assert.deepEqual((await a.loadLeaderboard()).map(x=>x.uid),['c','b','a']);
  await Promise.all([a.saveGameResult(),other.saveGameResult(),a.saveGameResult()]);
  assert.equal(d.writes.filter(([p])=>p==='users/a').length,1);
  assert.equal(u.profile.games,18);
  assert.equal(u.profile.wins,6);
  assert.equal(u.profile.totalScore,5500);
  assert.equal(u.profile.bestScore,2100);
  assert.equal(u.profile.correct,93);
  assert.equal(u.profile.wrong,14);
  assert.equal(u.profile.finalsPlayed,5);
  assert.equal(u.profile.finalWins,3);
  assert.equal(u.profile.achievements.legacy,123);
  assert.equal(u.profile.achievements.first_game,100);
  assert.deepEqual(u.profile.extra,{old:true});
  assert.deepEqual(u.packs,before.users.a.packs);
  assert.deepEqual(u.history.old,before.users.a.history.old);
  assert.equal(u.history[results.gameId].score,500);
  assert.deepEqual((await a.loadLeaderboard()).map(x=>x.uid),['c','a','b']);
  for(const key of ['games','wins','bestScore','correct','wrong','name','avatar'])
    assert.equal(d.data.leaderboard.a[key],u.profile[key]);
  assert.equal(d.data.leaderboard.a.extra,true);
  assert.deepEqual(d.data.leaderboard.b,before.leaderboard.b);
  assert.deepEqual(d.data.leaderboard.c,before.leaderboard.c);
});
test('host profile and history, practice mode and reload',async()=>{
  const d=database(), h=await client(d,'h');
  h.state.room={...results,testModeConfig:true};await h.saveGameResult();
  assert.equal(d.writes.length,0);
  h.state.room=clone(results);await h.saveGameResult();
  const again=await client(d,'h');again.state.room=clone(results);await again.saveGameResult();
  const p=await h.loadMyHostProfile();
  assert.equal(p.gamesHosted,9);assert.equal(p.questionsAsked,100);assert.equal(p.achievements.legacy,7);
  assert.equal(d.data.users.h.hostHistory.old.players,2);
  assert.equal(d.writes.length,1);
});
test('read and write failures keep old data intact, ranking retry does not recount',async()=>{
  const d=database(), a=await client(d,'a'), initial=clone(d.data);
  a.state.room=clone(results);
  for(const path of ['users/a/history/ABCD-1','users/a/profile','users/a']){
    d.failures.add(path);await a.saveGameResult();assert.deepEqual(d.data,initial);
    assert.equal(a.state.resultError,true);d.failures.clear();
  }
  d.failures.add('leaderboard/a');await a.saveGameResult();
  assert.equal(d.data.users.a.profile.games,18);assert.equal(a.state.rankingPending,true);
  assert.deepEqual(d.data.leaderboard,initial.leaderboard);
  d.failures.clear();await a.publishRanking('a',await a.loadMyProfile());await a.saveGameResult();
  assert.equal(d.data.leaderboard.a.games,18);assert.equal(d.data.users.a.profile.games,18);
});

const packText=Array.from({length:6},(_,i)=>'# Cat'+i+'\n'+[200,400,600,800,1000].map(v=>v+' | Q'+v+' | Answer').join('\n')).join('\n');
async function game(){
  const d=database(),h=await client(d,'h'),a=await client(d,'a'),b=await client(d,'b');
  d.data.rooms.FULL={hostId:'other'};
  h.setCodes(['FULL','ABCD']);await h.doHostCreate();
  assert.equal(d.data.rooms.FULL.hostId,'other');assert.equal(h.state.code,'ABCD');
  await Promise.all([a.doJoin(),b.doJoin()]);
  assert.deepEqual(Object.keys(d.data.rooms.ABCD.players).sort(),['a','b','h']);
  h.sync();const pack=await h.parseTextToPack(packText);
  assert.deepEqual(h.validatePack(pack),[]);
  Object.assign(h.state,{setupBuzzMode:'instant',setupTeamMode:false,setupDailyDouble:false,setupAntiSpam:false});
  await h.startGame(pack);h.sync();
  assert.equal(h.state.room.status,'board');
  return {d,h,a,b,pack,room:()=>d.data.rooms.ABCD};
}
test('code collision, parallel joins, same nickname and UID reconnect',async()=>{
  const {d,a,room}=await game();
  Object.assign(room().players.a,{score:400,teamId:1,scoreLog:[{d:400,t:1}]});
  room().currentPicker='a';
  const c=await client(d,'c');c.state.joinNameInput=' A ';await c.doJoin();
  assert.ok(c.state.err);assert.equal(room().players.c,undefined);
  assert.equal(room().currentPicker,'a');assert.equal(room().players.a.score,400);
  a.state.joinNameInput='Alex';await a.doJoin();
  assert.equal(room().players.a.name,'Alex');assert.equal(room().players.a.score,400);
  assert.equal(room().players.a.teamId,1);assert.equal(room().players.a.scoreLog[0].d,400);
});
test('simultaneous buzz, stale phase, expired buzz and timeout',async()=>{
  const {h,a,b,room}=await game();
  await h.pickCell(0,0);a.sync();b.sync();
  const phase=room().phaseId;
  await Promise.all([a.buzz(),b.buzz()]);
  assert.ok(['a','b'].includes(room().buzzedPlayer));assert.equal(room().questionState,'answering');
  assert.equal(Object.values(room().gameStats).reduce((n,s)=>n+s.buzzes,0),1);
  assert.equal(await h.phaseWrite(phase,{status:'bad'}),false);
  h.sync();await h.judge('1');h.sync();await h.backToBoard();h.sync();await h.pickCell(0,1);
  a.sync();a.state.now=room().buzzPhaseDeadline+100;await a.buzz();
  assert.equal(room().questionState,'buzzing');assert.ok(!room().buzzedPlayer);
  a.state.now=room().buzzPhaseDeadline-1;
  room().buzzPhaseDeadline=a.state.now;await a.buzz();
  assert.equal(room().questionState,'buzzing');
  h.state.now=a.state.now+500;h.sync();await h.timeoutBuzzPhase();
  assert.equal(room().questionState,'closed');
});
test('30 cells, scoring, final, replay clears old undo and round data',async()=>{
  const {h,a,b,room,pack}=await game();
  await h.pickCell(0,0);b.sync();await b.buzz();h.sync();await h.judge('0');
  assert.equal(room().players.b.score,-200);assert.equal(room().questionState,'buzzing');
  const stamp=room().players.b.scoreLog[0].t;
  a.sync();await a.buzz();h.sync();await h.judge('1');h.sync();await h.backToBoard();
  assert.equal(room().players.a.score,200);
  for(let i=1;i<30;i++){
    h.sync();await h.pickCell(Math.floor(i/5),i%5);h.state.now=room().buzzPhaseDeadline+500;
    h.sync();await h.timeoutBuzzPhase();h.sync();await h.backToBoard();
  }
  assert.equal(room().status,'round_done');assert.equal(Object.keys(room().usedCells).length,30);
  h.sync();h.state.setupFinalQ={category:'Cat',q:'Q',a:'A'};await h.startFinalRound();
  a.sync();a.state.finalBidLocal=100;await a.submitFinalBid();h.sync();await h.startFinalAnswerPhase();
  a.sync();a.state.finalAnswerLocal='A';await a.submitFinalAnswer();h.sync();await h.goFinalReveal();
  for(let i=0;i<2;i++){h.sync();await h.judgeFinalPlayer('a','correct')}
  h.sync();await h.finalizeFinal();assert.equal(room().players.a.score,300);
  h.sync();await h.playAgain();h.sync();await h.startGame(pack);h.sync();
  h.state.editingScorePlayerId='b';await h.undoScoreLog(stamp);
  assert.equal(room().players.b.score,0);assert.ok(!room().players.b.scoreLog);
  assert.ok(!room().roundScores);assert.ok(!room().gameStats);
});
test('teams, manual buzzer, Daily Double and countdown',async()=>{
  const {h,a,room,pack}=await game();
  room().players.a.teamId=1;room().players.b.teamId=2;
  Object.assign(h.state,{setupTeamMode:true,setupDailyDouble:true,setupBuzzMode:'manual'});
  h.sync();await h.startGame(pack);h.sync();await h.pickCell(0,0);assert.equal(room().questionState,'reading');
  h.sync();await h.openBuzz();a.sync();await a.buzz();h.sync();await h.judge('1');
  assert.equal(room().teamScores[1],200);
  h.sync();await h.backToBoard();h.sync();await h.pickCell(...Object.keys(room().dailyDoubles)[0].split('-').map(Number));
  h.sync();h.state.ddBidLocal=500;await h.submitDDBid();h.sync();await h.judge('0');
  assert.equal(room().teamScores[1],-300);
  h.sync();await h.backToBoard();room().buzzModeConfig='countdown';h.sync();await h.pickCell(1,0);
  h.state.now=room().countdownDeadline+100;h.sync();await h.openBuzzAfterCountdown();
  assert.equal(room().questionState,'buzzing');
});
test('bad imports rejected, standard values preserved',async()=>{
  const h=await client(database(),'h');
  for(const v of [100,400])await assert.rejects(h.parseTextToPack(packText.replace('200 |',v+' |')));
  const p=await h.parseTextToPack(packText);
  assert.deepEqual(p.categories[0].questions.map(q=>q.q),['Q200','Q400','Q600','Q800','Q1000']);
});
test('offline and unknown profiles never replace existing stats',async()=>{
  const d=database(),a=await client(d,'a');
  a.state.room=clone(results);a.state.connected=false;
  await a.saveGameResult();assert.equal(d.writes.length,0);
  a.state.connected=true;d.data.users.a.profile='unknown';
  await a.saveGameResult();assert.equal(d.writes.length,0);
  assert.equal(d.data.users.a.profile,'unknown');
});
test('new individual profile, current template and offline buzzer',async()=>{
  const {a,d,h,room}=await game();
  await h.pickCell(0,0);a.sync();a.state.connected=false;await a.buzz();
  assert.equal(room().questionState,'buzzing');
  a.state.connected=true;await a.buzz();h.sync();await h.judge('1');
  delete d.data.users.a;delete d.data.leaderboard.a;
  room().status='results';a.sync();await a.saveGameResult();
  assert.equal(d.data.users.a.profile.games,1);
  assert.equal(d.data.users.a.profile.totalScore,200);
  assert.equal(d.data.leaderboard.a.wins,1);
  assert.equal(d.data.leaderboard.a.correct,1);
});
