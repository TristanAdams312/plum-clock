/* Shared by the TV page and the phone page. */
'use strict';
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const KEY=new URLSearchParams(location.search).get('k')||'';
const DAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const plus=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x};
const at=(d,t)=>{const x=new Date(d),[h,m]=t.split(':');x.setHours(+h,+m,0,0);return x};
const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);

/* ---- settings and lists, kept by the server on the TV ---- */
const DEFAULTS={look:{bg:'#1d1f22',ink:'#f5f5f3',hot:'#9fd0f5',night:'#ffffff',dim:30},h24:false,nightFrom:'22:00',sunrise:15,morning:90,volume:50,
  place:null,units:'fahrenheit',cal:'',busKey:'',bus:null,walk:5,ride:8,trainRide:10,walkEnd:5,arriveBy:'09:00',workdays:[1,2,3,4,5],team:'NYI',train:null,dir:'N',lines:'',
  words:{go:'Getting to work',leave:'Before you leave',dinner:"Tonight's dinner",umbrella:'take an umbrella',boots:'wear boots',warm:'dress warm',hot:'keep it light',clear:'No umbrella needed today'}};
const DB={rev:'',data:{}};
const api=(path,params,opt)=>fetch('/api/'+path+'?'+new URLSearchParams({k:KEY,...params}),opt);
async function pull(){
  const r=await api('state',{rev:DB.rev});if(!r.ok)throw Error(await r.text());
  const j=await r.json();DB.rev=j.rev;if(!j.data)return false;
  const d={};for(const k in j.data)try{d[k]=JSON.parse(j.data[k])}catch{}
  DB.data=d;return true;
}
async function put(key,val){
  if(val==null)delete DB.data[key];else DB.data[key]=val;
  const r=await api('put',{key},{method:'POST',body:val==null?'':JSON.stringify(val)});
  if(!r.ok)throw Error(await r.text());
}
const S=()=>{const s=DB.data.settings||{};return{...DEFAULTS,...s,look:{...DEFAULTS.look,...s.look},words:{...DEFAULTS.words,...s.words}}};
const all=p=>Object.keys(DB.data).filter(k=>k.startsWith(p+'/')).map(k=>DB.data[k]).filter(x=>x&&typeof x==='object');
async function get(u){const r=await api('get',{u});if(!r.ok)throw Error(await r.text());return r}

/* ---- colors ---- */
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const mix=(a,b,t)=>{const x=rgb(a),y=rgb(b);return'#'+x.map((v,i)=>pad(Math.round(v+(y[i]-v)*t).toString(16))).join('')};
const lum=h=>{const[r,g,b]=rgb(h).map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b};
function paint(l){
  const light=lum(l.bg)>.4,v={bg:l.bg,deep:mix(l.bg,light?'#ffffff':'#000000',.38),line:mix(l.bg,l.ink,.24),soft:mix(l.ink,l.bg,.28),ink:l.ink,hot:l.hot,sky:mix(l.bg,l.hot,light?.3:.34),onhot:lum(l.hot)>.3?'#1a0c10':'#ffffff',night:mix('#000000',l.night,l.dim/100)};
  for(const k in v)document.documentElement.style.setProperty('--'+k,v[k]);
}

/* ---- alarms ---- */
const WINDOW=6e5,SNOOZE=54e4;
const runsOn=(a,d)=>a.days?.length?a.days.includes(d.getDay()):a.date===ymd(d);
function due(a,now){
  if(!a.on)return null;now=new Date(now);
  if(a.snooze&&+now<a.snooze+WINDOW)return +now>=a.snooze?new Date(a.snooze):null;
  for(const n of[0,-1]){const d=plus(now,n),t=at(d,a.time);if(runsOn(a,d)&&now>=t&&now-t<WINDOW&&a.ack!==ymd(d)+a.time)return t}
  return null;
}
function nextAt(a,now){
  if(!a.on)return null;now=new Date(now);
  if(a.snooze>now)return new Date(a.snooze);
  for(let n=0;n<8;n++){const d=plus(now,n),t=at(d,a.time);if(t>now&&runsOn(a,d))return t}
  return null;
}
const arm=(a,now=new Date())=>({...a,on:true,snooze:0,date:ymd(at(now,a.time)>now?now:plus(now,1)),ack:at(now,a.time)<=now?ymd(now)+a.time:null});
const soonest=now=>all('alarm').map(a=>[a,nextAt(a,now)]).filter(x=>x[1]).sort((a,b)=>a[1]-b[1])[0]||null;
const fmt=(d,h24=S().h24)=>{const h=d.getHours(),m=pad(d.getMinutes());return h24?[pad(h)+':'+m,'']:[(h%12||12)+':'+m,h<12?'AM':'PM']};
const fmtS=d=>fmt(d).join(' ').trim();
const daysText=a=>{const d=a.days||[];return d.length===7?'Every day':d.length===5&&!d.includes(0)&&!d.includes(6)?'Weekdays':d.length?[...d].sort().map(x=>DAYS[x]).join(', '):'Once'};

/* ---- weather: Open-Meteo ---- */
async function loadWeather(){
  const s=S(),p=s.place;if(!p)return null;
  const j=await(await get('https://api.open-meteo.com/v1/forecast?'+new URLSearchParams({latitude:p.lat,longitude:p.lon,current:'temperature_2m,apparent_temperature,weather_code',hourly:'temperature_2m,precipitation_probability,weather_code',daily:'temperature_2m_max,temperature_2m_min',temperature_unit:s.units,timezone:'auto',forecast_days:3}))).json();
  if(!j.hourly)throw Error('No forecast');
  const h=j.hourly,hours=h.time.map((t,i)=>({t:new Date(t),temp:Math.round(h.temperature_2m[i]),rain:h.precipitation_probability[i]||0,code:h.weather_code[i]}));
  return{now:Math.round(j.current.temperature_2m),feels:Math.round(j.current.apparent_temperature),code:j.current.weather_code,hours,days:j.daily.time.map((d,i)=>({d,hi:Math.round(j.daily.temperature_2m_max[i]),lo:Math.round(j.daily.temperature_2m_min[i])}))};
}
const sky=c=>c===0?'Clear':c<=2?'Partly cloudy':c===3?'Cloudy':c<=48?'Fog':c<=57?'Drizzle':c<=67?'Rain':c<=77?'Snow':c<=82?'Showers':c<=86?'Snow showers':'Thunderstorms';
const snowy=c=>c>=71&&c<=77||c===85||c===86;
/* One friendly line about the day, in words you can change on the phone. */
function advice(w,from,to){
  const W=S().words,cap=s=>s.charAt(0).toUpperCase()+s.slice(1),day=w.hours.filter(h=>+h.t+36e5>from&&h.t<to),wet=day.filter(h=>h.rain>=40),f=S().units==='fahrenheit';
  const temps=day.map(h=>h.temp),cold=temps.length&&Math.min(...temps)<=(f?40:5),hot=temps.length&&Math.max(...temps)>=(f?84:29);
  const feel=cold?W.warm:hot?W.hot:'';
  if(!wet.length)return{kind:'dry',text:feel?cap(feel):W.clear};
  const snow=wet.some(h=>snowy(h.code)),heavy=wet.length>=6||wet.some(h=>[63,65,67,81,82,95,96,99].includes(h.code));
  const when=wet[0].t<=from?'now':'after '+fmtS(wet[0].t).replace(':00','');
  return{kind:snow?'snow':'rain',text:`${snow?'Snow':'Rain'} ${when}, ${snow?W.boots:W.umbrella}${heavy&&!snow?' and '+W.boots:cold&&snow?' and '+W.warm:''}`};
}

/* ---- calendar: any iCal link ---- */
const calLinks=t=>String(t||'').split(/\s+/).filter(Boolean).map(u=>u.replace(/^(webcal|http):/i,'https:'));
function readEvents(text,from,to){
  const root=new ICAL.Component(ICAL.parse(text)),out=[];
  for(const z of root.getAllSubcomponents('vtimezone')){const t=new ICAL.Timezone(z);ICAL.TimezoneService.register(t.tzid,t)}
  const add=(it,a,b)=>{if(String(it.component.getFirstPropertyValue('status')||'').toUpperCase()==='CANCELLED')return;
    const s=a.toJSDate(),e=b?b.toJSDate():s;if(s<to&&(e>from||+s===+e&&s>=from))out.push({title:it.summary||'Busy',start:s,end:e,allDay:a.isDate,where:it.location||''})};
  const evs=root.getAllSubcomponents('vevent'),masters=new Set(evs.filter(v=>!v.hasProperty('recurrence-id')).map(v=>v.getFirstPropertyValue('uid')));
  for(const v of evs){
    const own=v.hasProperty('recurrence-id');if(own&&masters.has(v.getFirstPropertyValue('uid')))continue;
    try{const ev=new ICAL.Event(v);
      if(own||!ev.isRecurring()){add(ev,ev.startDate,ev.endDate);continue}
      const it=ev.iterator(),stop=+to+7*864e5;
      for(let n=0,t;n<20000&&(t=it.next());n++){const js=+t.toJSDate();if(js>stop)break;if(js<+from-40*864e5)continue;const o=ev.getOccurrenceDetails(t);add(o.item,o.startDate,o.endDate)}
    }catch{}
  }
  return out;
}
async function loadCalendar(now=new Date()){
  const links=calLinks(S().cal);if(!links.length)return null;
  const from=at(now,'00:00'),to=plus(from,2);let out=[];
  for(const u of links)out=out.concat(readEvents(await(await get(u)).text(),from,to));
  return out.sort((a,b)=>b.allDay-a.allDay||a.start-b.start);
}

/* ---- buses: MTA Bus Time. Needs a free key. ---- */
const BUS='https://bustime-classic.mta.info/api/',one=x=>Array.isArray(x)?x[0]:x;
function readBuses(j){
  const d=one(j?.Siri?.ServiceDelivery?.StopMonitoringDelivery),err=d?.ErrorCondition;
  if(err)throw Error(err.Description||err.OtherError?.ErrorText||'Bus Time refused the request');
  if(!d)throw Error('Bus Time sent no times');
  return(d.MonitoredStopVisit||[]).map(v=>{const m=v.MonitoredVehicleJourney||{},c=m.MonitoredCall||{},t=c.ExpectedArrivalTime||c.ExpectedDepartureTime;
    return{line:one(m.PublishedLineName)||'',to:one(m.DestinationName)||'',t:t?+new Date(t):null,far:c.ArrivalProximityText||c.Extensions?.Distances?.PresentableDistance||''}});
}
async function loadBuses(){const s=S();if(!s.busKey||!s.bus)return null;
  return readBuses(await(await get(BUS+'siri/stop-monitoring.json?'+new URLSearchParams({key:s.busKey,version:2,OperatorRef:'MTA',MonitoringRef:s.bus.stop.replace(/^.*_/,''),LineRef:s.bus.route,MaximumStopVisits:6}))).json())}
async function findBus(name){
  const s=S(),n=name.trim().toUpperCase().replace(/[\s-]*SBS$/,'+').replace(/\s/g,'');let last;
  for(const id of['MTA NYCT_'+n,'MTABC_'+n,'MTA NYCT_'+n+'+','MTABC_'+n+'+'])try{
    const j=await(await get(BUS+'where/stops-for-route/'+encodeURIComponent(id)+'.json?'+new URLSearchParams({key:s.busKey,includePolylines:false,version:2}))).json();
    const e=j.data?.entry||j.data,stops=Object.fromEntries((j.data?.references?.stops||j.data?.stops||[]).map(x=>[x.id,x.name]));
    const dirs=(e?.stopGroupings?.[0]?.stopGroups||[]).map(g=>({name:g.name?.name||one(g.name?.names)||'',stops:g.stopIds.map(i=>({id:i,name:stops[i]||i}))}));
    if(dirs.length)return{route:id,name:n.replace('+','-SBS'),dirs};
  }catch(e){last=e}
  throw Error(last?`Could not find ${name}. Check the route name and your key. (${last.message})`:`Could not find ${name}`);
}

/* ---- trains: MTA subway feeds, a compact binary format ---- */
const FEEDS={A:'-ace',C:'-ace',E:'-ace',B:'-bdfm',D:'-bdfm',F:'-bdfm',M:'-bdfm',G:'-g',J:'-jz',Z:'-jz',N:'-nqrw',Q:'-nqrw',R:'-nqrw',W:'-nqrw',L:'-l',SI:'-si'};
const feedsFor=(id,lines)=>[...new Set(lines==='SI'?['-si']:[...lines].map(l=>l==='S'?(id[0]==='H'?'-ace':id[0]==='S'?'-bdfm':''):FEEDS[l]??''))];
function fields(b,cb){
  let i=0;const num=()=>{let r=0,m=1,x;do{if(i>=b.length)throw Error('Cut-off train data');x=b[i++];r+=(x&127)*m;m*=128}while(x&128);return r};
  while(i<b.length){const k=num(),f=Math.floor(k/8),w=k%8;
    if(w===0)cb(f,num());else if(w===2){const n=num();if(i+n>b.length)throw Error('Cut-off train data');cb(f,b.subarray(i,i+n));i+=n}else if(w===5)i+=4;else if(w===1)i+=8;else throw Error('Unreadable train data')}
}
const txt=b=>new TextDecoder().decode(b);
function readTrains(buf,stop){
  const out=[];
  fields(new Uint8Array(buf),(f,e)=>{if(f!==2)return;fields(e,(f,u)=>{if(f!==3)return;
    let line='',last='',t=0;
    fields(u,(f,v)=>{
      if(f===1)fields(v,(f,x)=>{if(f===5)line=txt(x)});
      if(f===2){let id='',arr=0,dep=0;fields(v,(f,x)=>{if(f===4)id=txt(x);if(f===2)fields(x,(f,y)=>{if(f===2)arr=y});if(f===3)fields(x,(f,y)=>{if(f===2)dep=y})});last=id;if(id===stop)t=dep||arr}
    });
    if(t&&last!==stop)out.push({line:line.replace(/X$/,'').replace(/^(GS|FS|H)$/,'S'),t:t*1000,end:last});
  })});
  return out;
}
const stationName=id=>(STATIONS.find(s=>s[0]===id.slice(0,-1))||[])[1]||'';
async function loadTrains(){
  const s=S();if(!s.train)return null;const st=STATIONS.find(x=>x[0]===s.train);if(!st)return null;
  let out=[];for(const f of feedsFor(st[0],st[2]||'1'))out=out.concat(readTrains(await(await get('https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs'+f)).arrayBuffer(),s.train+s.dir));
  return out.filter(t=>!s.lines||s.lines.includes(t.line)).sort((a,b)=>a.t-b.t).map(t=>({...t,to:stationName(t.end)}));
}
/* Every bus you can still make, the first train it connects to, and when you walk in. */
function plan(buses,trains,s,now){
  const M=6e4,rows=[],door=t=>t?t.t+(s.trainRide+s.walkEnd)*M:null;now=+now;
  if(buses){for(const b of buses){if(b.t&&b.t-s.walk*M<now-3e4)continue;const train=b.t&&trains?.find(t=>t.t>=b.t+s.ride*M)||null;rows.push({bus:b,leave:b.t?b.t-s.walk*M:null,train,door:door(train)})}}
  else if(trains)for(const t of trains)if(t.t-s.walk*M>=now-3e4)rows.push({train:t,leave:t.t-s.walk*M,door:door(t)});
  rows.sort((a,b)=>(a.leave??1/0)-(b.leave??1/0));
  /* the latest one that still gets you in on time */
  const goal=+at(new Date(now),s.arriveBy),about=goal-(s.walkEnd+s.trainRide+4+(s.bus?s.ride:0)+s.walk)*M;
  let pick=-1;rows.forEach((r,i)=>{if(r.door&&r.door<=goal)pick=i});
  const i=Math.max(0,Math.min(pick-1,rows.length-3));
  return{rows:rows.slice(i,i+3),best:pick>=0?rows[pick]:rows.find(r=>r.leave)||null,onTime:pick>=0,goal,about};
}
const mins=(t,now)=>Math.max(0,Math.floor((t-now)/6e4));

/* ---- hockey: the NHL's own schedule ---- */
const TEAMS={ANA:'Anaheim Ducks',BOS:'Boston Bruins',BUF:'Buffalo Sabres',CGY:'Calgary Flames',CAR:'Carolina Hurricanes',CHI:'Chicago Blackhawks',COL:'Colorado Avalanche',CBJ:'Columbus Blue Jackets',DAL:'Dallas Stars',DET:'Detroit Red Wings',EDM:'Edmonton Oilers',FLA:'Florida Panthers',LAK:'Los Angeles Kings',MIN:'Minnesota Wild',MTL:'Montreal Canadiens',NSH:'Nashville Predators',NJD:'New Jersey Devils',NYI:'New York Islanders',NYR:'New York Rangers',OTT:'Ottawa Senators',PHI:'Philadelphia Flyers',PIT:'Pittsburgh Penguins',SJS:'San Jose Sharks',SEA:'Seattle Kraken',STL:'St. Louis Blues',TBL:'Tampa Bay Lightning',TOR:'Toronto Maple Leafs',UTA:'Utah Mammoth',VAN:'Vancouver Canucks',VGK:'Vegas Golden Knights',WSH:'Washington Capitals',WPG:'Winnipeg Jets'};
const nick=t=>t?.commonName?.default||(TEAMS[t?.abbrev]||t?.abbrev||'').split(' ').pop();
function readGames(j,team){
  return(j.games||[]).filter(g=>!['PPD','CNCL','SUSP'].includes(g.gameScheduleState)).map(g=>{
    const home=g.homeTeam?.abbrev===team,us=home?g.homeTeam:g.awayTeam,them=home?g.awayTeam:g.homeTeam,st=g.gameState;
    const tv=(g.tvBroadcasts||[]).find(b=>b.countryCode==='US'&&b.market===(home?'H':'A'))||(g.tvBroadcasts||[]).find(b=>b.countryCode==='US'&&b.market==='N');
    return{t:+new Date(g.startTimeUTC),tbd:g.gameScheduleState==='TBD',home,them:nick(them),us:nick(us),a:us?.score,b:them?.score,live:st==='LIVE'||st==='CRIT',over:st==='FINAL'||st==='OFF',tv:tv?.network||''};
  }).filter(g=>g.t).sort((x,y)=>x.t-y.t);
}
async function loadGames(){const s=S();if(!TEAMS[s.team])return null;
  return readGames(await(await get('https://api-web.nhle.com/v1/club-schedule-season/'+s.team+'/now')).json(),s.team)}
