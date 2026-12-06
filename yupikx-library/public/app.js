const $ = s => document.querySelector(s);
const tg = window.Telegram?.WebApp;
const initData = tg?.initData || '';
let allSeries = [], currentSeries = null, currentView = 'home', favorites = new Set();
const icons = {
home:'<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
heart:'<path d="M20.8 8.7c0 5.2-8.8 10.3-8.8 10.3S3.2 13.9 3.2 8.7A4.7 4.7 0 0 1 12 6.3a4.7 4.7 0 0 1 8.8 2.4Z"/>',
sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
search:'<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/>',
send:'<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
play:'<path d="m8 5 11 7-11 7z"/>'
};
function icon(name){return '<svg viewBox="0 0 24 24" aria-hidden="true">'+(icons[name]||icons.grid)+'</svg>'}
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
tg?.ready(); tg?.expand();
function toast(msg){const el=$('#toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2400)}
function poster(s){return s.poster_url?'<img loading="lazy" src="'+escapeHtml(s.poster_url)+'" alt="">':'<div class="poster-placeholder">Y</div>'}
function escapeHtml(v=''){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function card(s){return '<article class="series-card" data-id="'+s.id+'"><div class="poster">'+poster(s)+'<span class="poster-badge">'+escapeHtml(s.status||'SERIES').toUpperCase()+'</span><button class="favorite-btn" data-fav="'+s.id+'" aria-label="Save">'+icon('heart')+'</button></div><div class="card-meta"><h3>'+escapeHtml(s.title)+'</h3><p>'+[s.year||'',(s.genres||[]).slice(0,2).join(' · ')].filter(Boolean).join('  /  ')+'</p></div></article>'}
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{'Content-Type':'application/json','X-Telegram-Init-Data':initData,...opts.headers}});if(!r.ok){let e={};try{e=await r.json()}catch{}throw new Error(e.error||'Request failed')}return r.json()}
async function load(){try{const data=await api('/api/catalog');allSeries=data.series||[];render()}catch(e){$('#featuredGrid').innerHTML='<div class="empty-state">The library is getting ready. Please open again soon.</div>';console.error(e)}}
function render(){const featured=allSeries.filter(s=>s.featured).concat(allSeries.filter(s=>!s.featured)).slice(0,4);$('#featuredGrid').innerHTML=featured.length?featured.map(card).join(''):'<div class="empty-state">New series are coming soon.</div>';$('#latestGrid').innerHTML=allSeries.slice(0,5).map(card).join('');$('#catalogGrid').innerHTML=allSeries.map(card).join('')||'<div class="empty-state">No titles published yet.</div>';$('#catalogCount').textContent=allSeries.length+' titles';bindCards();animate()}
function bindCards(){document.querySelectorAll('.series-card').forEach(el=>el.addEventListener('click',e=>{if(e.target.closest('[data-fav]'))return;openSeries(el.dataset.id)}));document.querySelectorAll('[data-fav]').forEach(b=>b.addEventListener('click',async e=>{e.stopPropagation();try{const r=await api('/api/favorites/'+b.dataset.fav,{method:'POST'});r.favorite?favorites.add(Number(b.dataset.fav)):favorites.delete(Number(b.dataset.fav));toast(r.favorite?'Added to My list':'Removed from My list')}catch(err){toast(err.message)}}))}
function animate(){if(!window.gsap)return;gsap.fromTo('.series-card',{y:16,opacity:0},{y:0,opacity:1,duration:.5,stagger:.06,ease:'power2.out',clearProps:'all'})}
function showView(view){currentView=view;['home','catalog','favorites','detail'].forEach(v=>$('#'+v+'View').classList.toggle('hidden',v!==view));document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));$('#crumb').textContent=view==='home'?'Discover':view==='detail'?'Series':view==='favorites'?'My list':'Catalog';window.scrollTo({top:0,behavior:'smooth'});if(view==='favorites')loadFavorites()}
async function loadFavorites(){try{const d=await api('/api/favorites');$('#favoritesGrid').innerHTML=d.series.map(card).join('')||'<div class="empty-state">Your saved series will appear here.</div>';bindCards()}catch(e){$('#favoritesGrid').innerHTML='<div class="empty-state">Open this app through Telegram to sync your list.</div>'}}
async function openSeries(id){const s=allSeries.find(x=>String(x.id)===String(id));if(!s)return;try{const d=await api('/api/series/'+encodeURIComponent(s.slug));currentSeries=d;showView('detail');const x=d.series;$('#detailContent').innerHTML='<div class="detail-hero"><div>'+poster(x).replace('class="poster-placeholder"','class="detail-poster"')+'</div><div class="detail-copy"><div class="eyebrow muted">YUPIKX COLLECTION</div><h1>'+escapeHtml(x.title)+'</h1><p>'+escapeHtml(x.description||'Discover this series in Yupikx Library.')+'</p><div class="muted">'+escapeHtml((x.genres||[]).join(' · '))+'</div></div></div>'+d.seasons.map(se=>'<div class="season-block"><h3>'+(escapeHtml(se.title)||('Season '+se.season_number))+'</h3>'+d.episodes.filter(ep=>ep.season_id===se.id).map(ep=>'<div class="episode-row"><span class="episode-number">'+String(ep.episode_number).padStart(2,'0')+'</span><div><b>'+escapeHtml(ep.title)+'</b><div class="muted">'+escapeHtml(ep.duration||'Episode')+'</div></div><button data-play="'+ep.id+'">Play episode</button></div>').join('')+'</div>').join('');document.querySelectorAll('[data-play]').forEach(b=>b.addEventListener('click',()=>{const ep=d.episodes.find(e=>String(e.id)===b.dataset.play);let player=$('#player');if(!player){player=document.createElement('div');player.id='player';player.className='video-wrap';$('#detailContent').append(player)}player.innerHTML='<video controls playsinline autoplay src="/api/episodes/'+ep.id+'/stream"></video>'}))}catch(e){toast(e.message)}}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.goto)));
$('#exploreBtn').addEventListener('click',()=>showView('catalog'));
$('#backBtn').addEventListener('click',()=>showView('catalog'));
function toggleTheme(){const html=document.documentElement;html.dataset.theme=html.dataset.theme==='dark'?'light':'dark';localStorage.setItem('yupikx-theme',html.dataset.theme)}
$('#themeToggle').addEventListener('click',toggleTheme);$('#themeToggleMobile').addEventListener('click',toggleTheme);
const saved=localStorage.getItem('yupikx-theme');if(saved)document.documentElement.dataset.theme=saved;
$('#searchInput').addEventListener('input',e=>{const q=e.target.value.toLowerCase().trim();if(q){showView('catalog');const list=allSeries.filter(s=>(s.title+' '+(s.genres||[]).join(' ')).toLowerCase().includes(q));$('#catalogGrid').innerHTML=list.map(card).join('')||'<div class="empty-state">No matching series.</div>';bindCards()}});
$('#sortSelect').addEventListener('change',e=>{const list=[...allSeries];if(e.target.value==='az')list.sort((a,b)=>a.title.localeCompare(b.title));if(e.target.value==='newest')list.reverse();$('#catalogGrid').innerHTML=list.map(card).join('');bindCards()});
if(window.gsap){gsap.from('.hero-copy>*',{y:18,opacity:0,duration:.7,stagger:.1,ease:'power3.out'});gsap.to('.hero-monogram',{rotate:5,duration:4,yoyo:true,repeat:-1,ease:'sine.inOut'})}
load();
