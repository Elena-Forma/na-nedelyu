// Only a Supabase publishable/anon key belongs here. Never accept a service-role key.
import {PUBLIC_CLOUD} from './config.js';
const CONFIG_KEY='na-nedelyu-cloud-v1', SESSION_KEY='na-nedelyu-session-v1';
const readJSON=key=>{try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}};
let config=readJSON(CONFIG_KEY), session=readJSON(SESSION_KEY);
if(!config&&PUBLIC_CLOUD.url&&PUBLIC_CLOUD.key)configureCloud(PUBLIC_CLOUD.url,PUBLIC_CLOUD.key);
export const cloudConfigured=()=>!!config;
export const cloudUser=()=>session?.user||null;
export function configureCloud(url,key){
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url))throw new Error('Нужен адрес проекта вида https://…supabase.co.');
  if(key.startsWith('sb_secret_'))throw new Error('Секретный ключ нельзя сохранять в браузере. Используй publishable или anon key.');
  if(key.startsWith('eyJ')){let payload;try{payload=JSON.parse(atob(key.split('.')[1].replaceAll('-','+').replaceAll('_','/')));}catch{throw new Error('Некорректный ключ.');}if(payload.role!=='anon')throw new Error('Допустим только публичный anon key.');}
  else if(!key.startsWith('sb_publishable_'))throw new Error('Нужен публичный publishable или anon key.');
  config={url:url.replace(/\/$/,''),key};localStorage.setItem(CONFIG_KEY,JSON.stringify(config));session=null;localStorage.removeItem(SESSION_KEY);
}
async function request(path,{method='GET',body,auth=true,extra={}}={}){
  if(!config)throw new Error('Общая база пока не подключена.');
  if(auth&&session&&session.expires_at*1000<Date.now()+60000){const refreshed=await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:session.refresh_token},auth:false});setSession(refreshed);}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
  try{const res=await fetch(config.url+path,{method,headers:{apikey:config.key,'Content-Type':'application/json',...(auth&&session?{Authorization:`Bearer ${session.access_token}`} : {}),...extra},...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal});
    const data=await res.json().catch(()=>null);if(!res.ok)throw new Error(data?.message||data?.msg||data?.error_description||data?.error||`Ошибка подключения (${res.status})`);return data;
  }catch(e){if(e.name==='AbortError')throw new Error('Сервер не ответил. Локальные изменения сохранены.');throw e;}finally{clearTimeout(timer);}
}
function setSession(data){session={...data,expires_at:data.expires_at||Math.floor(Date.now()/1000)+data.expires_in};localStorage.setItem(SESSION_KEY,JSON.stringify(session));}
export async function signIn(email,password){const data=await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password},auth:false});setSession(data);return data.user;}
export async function signUp(email,password){const data=await request('/auth/v1/signup',{method:'POST',body:{email,password},auth:false});if(data.access_token)setSession(data);return !!data.access_token;}
export async function signOut(){try{await request('/auth/v1/logout',{method:'POST'});}finally{session=null;localStorage.removeItem(SESSION_KEY);}}
export const rpc=(name,body={})=>request(`/rest/v1/rpc/${name}`,{method:'POST',body});
export const getHousehold=()=>rpc('get_my_household');
export const createHousehold=state=>rpc('create_household',{initial_state:state});
export const joinHousehold=code=>rpc('join_household',{invite_code:code.trim().toUpperCase()});
export const createInvite=()=>rpc('make_invite');
export const loadFamily=id=>request(`/rest/v1/households?id=eq.${encodeURIComponent(id)}&select=id,state,revision,updated_at`).then(rows=>rows[0]||null);
export const saveFamily=(id,state,revision)=>rpc('save_household',{household_id:id,new_state:state,expected_revision:revision});
