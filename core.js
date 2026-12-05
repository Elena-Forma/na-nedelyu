import { FOODS, RECIPES, MEALS } from './data.js';

export const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const norm = s => String(s || '').toLowerCase().replaceAll('ё', 'е').trim();
export const round = (n, digits = 0) => Math.round((Number(n) + Number.EPSILON) * 10 ** digits) / 10 ** digits;
export const byRecipe = id => RECIPES.find(r => r.id === id);
export const localDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Novosibirsk', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
export function addDays(date, count) { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + count); return d.toISOString().slice(0, 10); }
export function monday(date = localDate()) { const d = new Date(`${date}T12:00:00Z`); return addDays(date, -((d.getUTCDay() + 6) % 7)); }
export function initialState() {
  const today=localDate(), start=monday(today);
  return { version:1, profiles:[{id:'me', name:'Вы', kcal:1550, protein:null, allergies:[], excluded:'', disliked:'', liked:'паста, курица, морепродукты, запеканка', active:true}, {id:'person-2', name:'Участник 2', kcal:null, protein:null, allergies:[], excluded:'', disliked:'', liked:'', active:true}],
    settings:{week:today===start?start:addDays(start,7), span:2, sharedMain:true, freezer:false, budget:6000, breakfastTime:20, mainTime:40, wishes:'', skipped:[], memberIds:['me','person-2']},
    inventory:[], prices:{}, plan:null, checked:{}, favorites:[], customShopping:[], onboarding:false };
}
export function nutrition(recipe, units = 1) {
  const sums = {kcal:0,p:0,f:0,c:0};
  for(const item of recipe.items) for(const key of Object.keys(sums)) sums[key] += FOODS[item.id][key] * item.g / 100 * units;
  return sums;
}
export function recipePrice(recipe, prices = {}, units = 1) { return recipe.items.reduce((s,i) => s + i.g / 1000 * (prices[i.id] ?? FOODS[i.id].price) * units, 0); }
export const splitTerms = text => String(text || '').split(/[,;\n]+/).map(norm).filter(Boolean);
export function matchesFood(term, id) {
  const f = FOODS[id], t = norm(term);
  if (!f || !t) return false;
  return [f.name, ...f.aliases, ...f.allergens].some(s => { const n = norm(s); return n === t || n.includes(t) || (n.length >= 4 && t.includes(n)); });
}
export function recipeAllowed(recipe, profiles) {
  return profiles.every(p => [...(p.allergies || []), ...splitTerms(p.excluded), ...splitTerms(p.disliked)].every(term => !recipe.items.some(i => matchesFood(term, i.id))));
}
export function wishRules(text) {
  const exclusions = []; const positive = norm(text).replace(/без\s+([^.!;\n]+)/g, (_, list) => { exclusions.push(...list.split(/,|\s+и\s+/).map(s => s.trim()).filter(Boolean)); return ''; });
  return {exclusions, positive};
}
function random(seed) { let n = seed >>> 0; return () => { n = (n * 1664525 + 1013904223) >>> 0; return n / 4294967296; }; }
function ingredientStock(state, id) { return state.inventory.filter(i => i.foodId === id && i.kind !== 'ready' && !isExpired(i)).reduce((s,i) => s+i.g, 0); }
export const isExpired = item => !!item.expires && item.expires < localDate();
function buildPlanOnce(state, seed) {
  const settings = structuredClone(state.settings);
  const people = state.profiles.filter(p => settings.memberIds.includes(p.id));
  if(!people.length) throw new Error('Выбери хотя бы одного участника недели.');
  const rules = wishRules(settings.wishes);
  const filteredPeople = [...people, {allergies:[], excluded:rules.exclusions.join(','), disliked:''}];
  const hardTerms = filteredPeople.flatMap(p => [...(p.allergies || []), ...splitTerms(p.excluded)]);
  const unknown = hardTerms.filter(t => !Object.keys(FOODS).some(id => matchesFood(t,id)));
  if(unknown.length) throw new Error(`Не могу надёжно проверить исключение «${unknown[0]}» по текущему справочнику. Уточни название продукта в профиле. Меню не создано.`);
  const eligible = RECIPES.filter(r => recipeAllowed(r, filteredPeople));
  const rand = random(seed), usage = {}, groups = new Map(), slots = [], warnings = [];
  const preferred = norm(`${people.map(p=>p.liked).join(',')},${rules.positive}`);
  function choose(kind) {
    const candidates = eligible.filter(r=>r.kind===kind && r.time <= (kind==='breakfast'? settings.breakfastTime:settings.mainTime) && (kind==='breakfast' || !settings.freezer || r.freeze));
    if(!candidates.length) throw new Error(`Не нашлось подходящих блюд для ${kind==='breakfast'?'завтрака':'обеда и ужина'}. Проверь исключения, время и режим заготовок.`);
    const scored = candidates.map(r => {
      const n = nutrition(r), preference = r.tags.filter(t => preferred.includes(norm(t))).length;
      const stocked = r.items.reduce((s,i)=>s+Math.min(1,ingredientStock(state,i.id)/i.g),0)/r.items.length;
      const budgetPerServing=settings.budget>0?settings.budget/(people.length*21):Infinity;
      const pricePenalty=Math.max(0,recipePrice(r,state.prices)/budgetPerServing-1)*1.3;
      return {r, score:rand()*3 + preference*1.5 + stocked*1.5 + (n.p/n.kcal)*10 - (usage[r.id]||0)*4 - pricePenalty + (state.favorites.includes(r.id)?0.8:0)};
    }).sort((a,b)=>b.score-a.score);
    const recipe = scored[0].r; usage[recipe.id]=(usage[recipe.id]||0)+1; return recipe;
  }
  for(let day=0;day<7;day++) for(const meal of Object.keys(MEALS)) {
    const key = `${day}-${meal}`; if(settings.skipped.includes(key)) continue;
    const groupKey = meal==='breakfast' ? key : `${settings.sharedMain?'main':meal}-${Math.floor(day/settings.span)}`;
    let batch = groups.get(groupKey);
    if(!batch) { const recipe=choose(meal==='breakfast'?'breakfast':'main'); batch={id:uid(),recipeId:recipe.id,day:settings.freezer && meal!=='breakfast'?0:day, units:0, servings:0, cooked:false, storage:settings.freezer && meal!=='breakfast'?'freezer':'fridge'}; groups.set(groupKey,batch); }
    const recipe=byRecipe(batch.recipeId), n=nutrition(recipe), share=meal==='breakfast'?0.28:0.36;
    const portions=people.map(p=>({profileId:p.id, units:p.kcal?round(Math.min(2.5,Math.max(0.5,p.kcal*share/n.kcal)),2):1}));
    batch.units=round(batch.units+portions.reduce((s,p)=>s+p.units,0),2); batch.servings+=people.length;
    slots.push({id:key,day,meal,batchId:batch.id,portions,eaten:false});
  }
  if(!slots.length) throw new Error('Все приёмы пищи пропущены. Выбери хотя бы один.');
  if(settings.freezer) warnings.push('Для заготовок предусмотрена заморозка. Укажи даты хранения для каждой партии. Вакуумирование не заменяет охлаждение и заморозку.');
  if(people.some(p=>!p.kcal)) warnings.push('Для участников без цели по калориям используется базовая порция рецепта.');
  if(people.some(p=>p.kcal)) warnings.push('При пропуске приёма пищи его калории не перераспределяются. КБЖУ — расчётные значения.');
  return {id:uid(),week:settings.week,settings,profileIds:people.map(p=>p.id),slots,batches:[...groups.values()],warnings,createdAt:new Date().toISOString()};
}
export function buildPlan(state,seed=Date.now()) {
  let best=buildPlanOnce(state,seed),cost=shoppingCost({...state,plan:best});
  // Budget is a soft constraint; never relax allergies or exclusions to hit it.
  if(state.settings.budget>0&&cost>state.settings.budget)for(let attempt=1;attempt<=24;attempt++){
    const next=buildPlanOnce(state,seed+attempt*7919),nextCost=shoppingCost({...state,plan:next});
    if(nextCost<cost){best=next;cost=nextCost;}if(cost<=state.settings.budget)break;
  }
  return best;
}
// A ready portion means one base portion from the recipe. Allocation is shared across batches.
export function allocateReady(state) {
  const available = new Map(state.inventory.filter(i=>i.kind==='ready'&&!isExpired(i)).map(i=>[i.id,i.units]));
  const result = {};
  for(const batch of state.plan?.batches || []) {
    if(batch.cooked) { result[batch.id]={units:0,allocations:[],toCook:0}; continue; }
    const remainingSlots = state.plan.slots.filter(s=>s.batchId===batch.id&&!s.eaten);
    const needed = remainingSlots.reduce((s,slot)=>s+slot.portions.reduce((a,p)=>a+p.units,0),0);
    let left=needed; const allocations=[];
    const lastDate=addDays(state.plan.week,Math.max(...remainingSlots.map(s=>s.day),0));
    for(const item of state.inventory.filter(i=>i.kind==='ready'&&i.recipeId===batch.recipeId&&!isExpired(i)&&(!i.expires||i.expires>=lastDate))) {
      const taken=Math.min(left,available.get(item.id)||0); if(taken>0){allocations.push({id:item.id,units:taken});available.set(item.id,(available.get(item.id)||0)-taken);left-=taken;}
    }
    result[batch.id]={units:round(needed-left,2),allocations,toCook:round(left,2)};
  }
  return result;
}
export function shopping(state) {
  const ready=allocateReady(state), need={},used={};
  const available=state.inventory.filter(i=>i.kind!=='ready'&&!isExpired(i)).map(i=>({...i})).sort((a,b)=>(a.expires||'9999').localeCompare(b.expires||'9999'));
  for(const b of [...state.plan?.batches||[]].sort((a,b)=>a.day-b.day)) if(!b.cooked) for(const item of byRecipe(b.recipeId).items){
    let g=item.g*(ready[b.id]?.toCook??b.units);if(g<=.001)continue;need[item.id]=(need[item.id]||0)+g;
    const cookDate=addDays(state.plan.week,b.day);
    for(const stock of available.filter(i=>i.foodId===item.id&&(!i.expires||i.expires>=cookDate))){const taken=Math.min(g,stock.g);stock.g-=taken;g-=taken;used[item.id]=(used[item.id]||0)+taken;}
  }
  return Object.entries(need).map(([id,g])=>{const stock=used[id]||0,step=id==='egg'?50:5;return {id,need:round(g),stock:round(stock),g:Math.max(0,Math.ceil((g-stock-.00001)/step)*step),price:state.prices[id]??FOODS[id].price};}).sort((a,b)=>FOODS[a.id].category.localeCompare(FOODS[b.id].category,'ru')||FOODS[a.id].name.localeCompare(FOODS[b.id].name,'ru'));
}
export function shoppingCost(state) {return shopping(state).reduce((s,i)=>s+i.g/1000*i.price,0);}
export function dayNutrition(state, day, profileId) {
  const total={kcal:0,p:0,f:0,c:0};
  for(const slot of state.plan?.slots.filter(s=>s.day===day)||[]) {
    const portion=slot.portions.find(p=>p.profileId===profileId); if(!portion)continue;
    const recipe=byRecipe(state.plan.batches.find(b=>b.id===slot.batchId).recipeId), n=nutrition(recipe,portion.units);
    for(const key of Object.keys(total)) total[key]+=n[key];
  } return total;
}
export function replaceBatch(state,batchId,recipeId) {
  const b=state.plan.batches.find(b=>b.id===batchId), r=byRecipe(recipeId);
  if(!b||!r||b.cooked||state.plan.slots.some(s=>s.batchId===b.id&&s.eaten)) throw new Error('Приготовленную или начатую партию заменить нельзя.');
  const people=state.profiles.filter(p=>state.plan.profileIds.includes(p.id));
  const rules=wishRules(state.plan.settings.wishes);
  if(!recipeAllowed(r,[...people,{excluded:rules.exclusions.join(',')}]))throw new Error('Блюдо не соответствует ограничениям участников.');
  const original=byRecipe(b.recipeId);
  if(r.kind!==original.kind || r.time>(r.kind==='breakfast'?state.plan.settings.breakfastTime:state.plan.settings.mainTime) || (b.storage==='freezer'&&!r.freeze))throw new Error('Блюдо не подходит по времени или способу хранения.');
  b.recipeId=r.id;b.units=0;
  for(const slot of state.plan.slots.filter(s=>s.batchId===b.id)) for(const p of slot.portions){const person=people.find(x=>x.id===p.profileId);p.units=person?.kcal?round(Math.min(2.5,Math.max(.5,person.kcal*(slot.meal==='breakfast'?.28:.36)/nutrition(r).kcal)),2):1;b.units=round(b.units+p.units,2);}
  state.checked={};
}
export function receiveShopping(state, ids) {
  const list=shopping(state).filter(i=>ids.includes(i.id)&&i.g>0);
  for(const row of list) state.inventory.push({id:uid(),kind:'product',foodId:row.id,g:row.g,location:'fridge',expires:'',added:localDate()});
  for(const id of ids) delete state.checked[id];return list.length;
}
export function cookBatch(state,batchId) {
  const batch=state.plan?.batches.find(b=>b.id===batchId);if(!batch||batch.cooked)throw new Error('Эта партия уже отмечена приготовленной.');
  const alloc=allocateReady(state)[batchId];
  const shortages=byRecipe(batch.recipeId).items.filter(i=>ingredientStock(state,i.id)+.01 < i.g*alloc.toCook);
  if(shortages.length)throw new Error(`В запасах не хватает: ${shortages.map(i=>FOODS[i.id].name).join(', ')}. Добавь купленные продукты перед готовкой.`);
  for(const i of byRecipe(batch.recipeId).items){let needed=i.g*alloc.toCook;const stocks=state.inventory.filter(x=>x.kind!=='ready'&&x.foodId===i.id&&!isExpired(x)).sort((a,b)=>(a.expires||'9999').localeCompare(b.expires||'9999'));for(const stock of stocks){const taken=Math.min(needed,stock.g);stock.g=round(stock.g-taken,3);needed-=taken;}}
  // Reserve existing leftovers into this batch, so another batch cannot consume them twice.
  const dates=alloc.allocations.map(a=>state.inventory.find(i=>i.id===a.id)?.expires).filter(Boolean).sort();
  for(const a of alloc.allocations){const stock=state.inventory.find(i=>i.id===a.id);stock.units=round(stock.units-a.units,3);}
  const readyId=uid(), units=round(alloc.toCook+alloc.units,2);
  state.inventory=state.inventory.filter(i=>i.kind==='ready'?i.units>.001:i.g>.001);
  state.inventory.push({id:readyId,kind:'ready',recipeId:batch.recipeId,units,location:batch.storage,expires:dates[0]||'',added:localDate(),batchId:batch.id});
  batch.cooked=true;batch.readyId=readyId;batch.cookedAt=localDate();return alloc.toCook;
}
export function eatSlot(state,slotId) {
  const slot=state.plan?.slots.find(s=>s.id===slotId);if(!slot||slot.eaten)throw new Error('Этот приём пищи уже отмечен.');
  const batch=state.plan.batches.find(b=>b.id===slot.batchId);if(!batch.cooked)throw new Error('Сначала отметь партию приготовленной: продукты будут списаны один раз.');
  const stock=state.inventory.find(i=>i.id===batch.readyId);const units=slot.portions.reduce((s,p)=>s+p.units,0);
  if(!stock||isExpired(stock)||stock.units+.01<units)throw new Error('Готовых порций не хватает или истекла указанная дата хранения. Проверь запасы.');
  stock.units=round(stock.units-units,3);slot.eaten=true;state.inventory=state.inventory.filter(i=>i.kind==='ready'?i.units>.001:i.g>.001);
}
export function parsePantry(text) {
  const parsed=[], errors=[];
  for(const line of text.split(/[\n;]+/).map(s=>s.trim()).filter(Boolean)){
    const match=line.match(/(\d+(?:[.,]\d+)?)\s*(килограмм[а-я]*|кг|грамм[а-я]*|гр\.?|г(?=\s|$)|штук[а-я]*|шт\.?|яиц(?=\s|$))/i);
    if(!match){errors.push(`«${line}»: укажи количество в г, кг или штуках для яиц`);continue;}
    let quantity=Number(match[1].replace(',','.'));const unit=norm(match[2]);
    const label=norm(line.replace(match[0],'') || (/яиц/.test(unit)?'яйца':''));
    let options=Object.keys(FOODS).filter(id=>matchesFood(label,id));
    if(!options.length)options=Object.keys(FOODS).filter(id=>FOODS[id].aliases.some(a=>label.includes(norm(a))&&norm(a).length>=3));
    if(options.length!==1){errors.push(`«${line}»: ${options.length?'название неоднозначно':'продукт не найден'}, выбери его из справочника`);continue;}
    const foodId=options[0];if(unit.startsWith('к'))quantity*=1000;
    else if(unit.startsWith('шт')||unit.startsWith('яиц')){if(foodId!=='egg'){errors.push(`«${line}»: для этого продукта нужен вес в граммах`);continue;}quantity*=50;}
    if(!Number.isFinite(quantity)||quantity<=0||quantity>100000){errors.push(`«${line}»: проверь количество`);continue;}
    parsed.push({foodId,g:quantity});
  }return {parsed,errors};
}
export function validateState(state) {
  const fail=text=>{throw new Error(text);},object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
  const validNumber=(n,max=1000000)=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=max;
  const idOK=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(id);
  const textOK=(text,max=2000)=>typeof text==='string'&&text.length<=max;
  const dateOK=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(new Date(`${date}T12:00:00Z`).getTime());
  if(!object(state)||state.version!==1||!Array.isArray(state.profiles)||!state.profiles.length||state.profiles.length>6||!object(state.settings)||!Array.isArray(state.inventory)||state.inventory.length>5000)fail('Это не файл данных приложения «На неделю».');
  for(const p of state.profiles){if(!object(p)||!idOK(p.id)||!textOK(p.name,40)||!p.name||!Array.isArray(p.allergies)||!p.allergies.every(a=>textOK(a,100))||!textOK(p.excluded)||!textOK(p.disliked)||!textOK(p.liked)||(p.kcal!==null&&!validNumber(p.kcal,6000))||(p.protein!==null&&!validNumber(p.protein,300)))fail('Некорректный профиль.');}
  if(new Set(state.profiles.map(p=>p.id)).size!==state.profiles.length)fail('Повторяющиеся участники.');
  for(const i of state.inventory){if(!object(i)||!idOK(i.id)||!['product','ready'].includes(i.kind)||!['fridge','freezer','shelf'].includes(i.location)||(i.expires&&!dateOK(i.expires))||(i.kind==='ready'?!byRecipe(i.recipeId)||!validNumber(i.units,10000):!Object.hasOwn(FOODS,i.foodId)||!validNumber(i.g)))fail('Некорректные запасы.');}
  if(new Set(state.inventory.map(i=>i.id)).size!==state.inventory.length)fail('Повторяющиеся записи запасов.');
  const checkSettings=s=>object(s)&&Array.isArray(s.memberIds)&&s.memberIds.every(id=>state.profiles.some(p=>p.id===id))&&Array.isArray(s.skipped)&&s.skipped.every(id=>/^[0-6]-(breakfast|lunch|dinner)$/.test(id))&&Number.isInteger(s.span)&&s.span>=1&&s.span<=3&&dateOK(s.week)&&validNumber(s.budget,100000)&&validNumber(s.breakfastTime,120)&&validNumber(s.mainTime,120)&&textOK(s.wishes)&&typeof s.sharedMain==='boolean'&&typeof s.freezer==='boolean';
  if(!checkSettings(state.settings))fail('Некорректные настройки недели.');
  if(state.plan){const plan=state.plan;if(!object(plan)||!idOK(plan.id)||!dateOK(plan.week)||!Array.isArray(plan.batches)||plan.batches.length>21||!Array.isArray(plan.slots)||plan.slots.length>21||!Array.isArray(plan.profileIds)||!plan.profileIds.length||!plan.profileIds.every(id=>state.profiles.some(p=>p.id===id))||!checkSettings(plan.settings)||!Array.isArray(plan.warnings)||!plan.warnings.every(w=>textOK(w)))fail('Некорректный план.');
    for(const b of plan.batches)if(!object(b)||!byRecipe(b.recipeId)||!validNumber(b.units,10000)||!validNumber(b.servings,200)||!idOK(b.id)||!Number.isInteger(b.day)||b.day<0||b.day>6||!['freezer','fridge'].includes(b.storage)||(b.actualYield&&!validNumber(b.actualYield,100000)))fail('Некорректная партия.');
    for(const s of plan.slots)if(!object(s)||!idOK(s.id)||!Number.isInteger(s.day)||s.day<0||s.day>6||!Object.hasOwn(MEALS,s.meal)||!plan.batches.some(b=>b.id===s.batchId)||!Array.isArray(s.portions)||!s.portions.length||!s.portions.every(p=>validNumber(p.units,100)&&plan.profileIds.includes(p.profileId)))fail('Некорректные порции.');
    if(new Set(plan.batches.map(b=>b.id)).size!==plan.batches.length||new Set(plan.slots.map(s=>s.id)).size!==plan.slots.length)fail('Повторяющиеся блюда плана.');
  }
  if(!object(state.prices)||Object.entries(state.prices).some(([id,p])=>!Object.hasOwn(FOODS,id)||!validNumber(p,100000)))fail('Некорректные цены.');
  if(!object(state.checked)||!Array.isArray(state.favorites)||!state.favorites.every(id=>byRecipe(id))||!Array.isArray(state.customShopping)||state.customShopping.length>500||!state.customShopping.every(i=>object(i)&&idOK(i.id)&&textOK(i.text,150)&&typeof i.done==='boolean'))fail('Некорректный список покупок.');
  return state;
}
