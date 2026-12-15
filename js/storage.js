// Radrouten-Radar – Modul „storage“
import { STORE_KEY } from './config.js';
import { state } from './state.js';
import { $ } from './util.js';
import { setStart } from './start.js';
import { PROFILE_REPLACED, toggleCustom } from './routing.js';
import { nextFullHour, toLocalInput } from './weather.js';
import { addTarget, toast } from './targets.js';
import { normalizeWeights } from './ranking.js';

/* ================================================================ Persistenz (localStorage) */
let restoring=false;   // während restore() nicht speichern, sonst würde ein Zwischenstand (ohne Ziele) die gespeicherten Daten überschreiben
export function save(){
  if(restoring) return;
  try{
    localStorage.setItem(STORE_KEY,JSON.stringify({
      start:state.start, startName:state.startName, radiusKm:state.radiusKm,
      profile:$('profile').value, customProfile:$('customProfile').value, server:$('server').value, customServer:$('customServer').value,
      startTime:$('startTime').value, speed:$('speed').value, hpd:$('hpd').value, wxMode:$('wxMode').value,
      routeColor:$('routeColor').value, showArrows:$('showArrows').checked, arrowsAll:$('arrowsAll').checked, optWeights:state.optWeights,
      retDefault:$('retDefault').value, maxDur:$('maxDur').value, paceModel:$('paceModel').value, mass:$('mass').value,
      defaultPause:state.defaultPause??0,
      targets:state.routes.map(r=>({lat:r.latlng.lat,lng:r.latlng.lng,name:r.name,retMode:r.retMode,pausePct:r.pausePct||0}))
    }));
  }catch{}
}
// Frühere Einstellungen umstellen: bikerouter-Engine → brouter.de, nicht mehr angebotene Profile → nächstliegendes Profil
const PROFILE_LABEL=p=>({'m11n-gravel':'Gravel (m11n)','MTB':'MTB','randonneur':'Randonneur','ffmbb-long-distance-cycling':'Langstrecke (ffmbb)'})[p]||p;
export function migrateSettings(s){
  if(s.server==='auto'||s.server==='bikerouter') s.server='brouter';
  const old=s.profile==='__custom'?s.customProfile:s.profile, rep=PROFILE_REPLACED[old];
  if(rep){
    s.profile=rep; if(old===s.customProfile) s.customProfile='';
    const label=$('profile').querySelector(`option[value="${rep}"]`)?.textContent||rep;
    setTimeout(()=>toast(`Das Profil „${PROFILE_LABEL(old)}“ gibt es nur bei bikerouter.de, das keine Anfragen anderer Apps zulässt – stattdessen wird „${label}“ verwendet.`,{ms:10000}),300);
  }
  return s;
}
function readStored(){ try{ return JSON.parse(localStorage.getItem(STORE_KEY)||'null'); }catch{ return null; } }
export function restore(s=readStored()){   // beim Programmstart: gespeicherte oder per Link geteilte Planung übernehmen
  $('startTime').value=toLocalInput(new Date(nextFullHour()*1000));
  if(s) migrateSettings(s);
  if(!s) return;
  ['profile','customProfile','server','customServer','speed','hpd','wxMode','routeColor','retDefault','maxDur','paceModel','mass'].forEach(k=>{ if(s[k]!=null&&s[k]!=='') $(k).value=s[k]; });
  if(s.showArrows!=null) $('showArrows').checked=s.showArrows;
  if(s.optWeights){ Object.assign(state.optWeights,s.optWeights); normalizeWeights(); }
  if(s.arrowsAll!=null) $('arrowsAll').checked=s.arrowsAll;
  if(s.startTime){ const t=new Date(s.startTime).getTime(); if(isFinite(t)&&t>Date.now()-3600e3) $('startTime').value=s.startTime; }
  toggleCustom();
  if(s.radiusKm){ state.radiusKm=s.radiusKm; $('radius').value=s.radiusKm; }
  const okLL=p=>p&&isFinite(p.lat)&&isFinite(p.lng)&&Math.abs(p.lat)<=90;
  if(okLL(s.start)){
    restoring=true;
    try{
      setStart(s.start,s.startName,{recompute:false});
      if(s.defaultPause!=null) state.defaultPause=+s.defaultPause||0;
      (s.targets||[]).filter(okLL).forEach(t=>{
        try{ addTarget(t,t.name,{retMode:t.retMode||'none',pausePct:+t.pausePct||0}); }catch(e){ console.warn('Ziel nicht wiederhergestellt',t,e); }
      });
    } finally { restoring=false; }
    save();
  }
}
