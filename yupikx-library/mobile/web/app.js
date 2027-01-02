const $ = s => document.querySelector(s);
const isYupikxMobileApp=(()=>{try{return new URLSearchParams(window.location.search).get('yxapp')==='1'||!!window.Capacitor?.isNativePlatform?.()}catch{return !!window.Capacitor?.isNativePlatform?.()}})();
const API_BASE=isYupikxMobileApp?'https://yupikx-library.onrender.com':'';
let tg = window.Telegram?.WebApp;
let initData = tg?.initData || '';
let allSeries = [], allCatalogs = [], searchIndex = [], searchDebounceTimer = null, catalogResults = [], currentSeries = null, currentView = 'home', detailReturnView = 'home', favorites = new Set(), selectedCatalog = 'all', selectedGenre = '', selectedYear = '', episodeCountdownInterval=null;
let spotlightTimer = null, spotlightCurrentId = null;
let spotlightPreviewTimer = null, spotlightPreviewIndex = 0;
const HISTORY_KEY='yupikx-watch-history-v1';
function readHistory(){try{return JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]').filter(x=>x&&x.id).slice(0,30)}catch{return []}}
function saveHistory(items){try{localStorage.setItem(HISTORY_KEY,JSON.stringify(items.slice(0,30)))}catch{}}
const FAVORITES_KEY='yupikx-guest-favorites-v1';
function readFavorites(){try{return new Set((JSON.parse(localStorage.getItem(FAVORITES_KEY)||'[]')||[]).map(Number).filter(Number.isFinite))}catch{return new Set()}}
function saveFavorites(){try{localStorage.setItem(FAVORITES_KEY,JSON.stringify([...favorites]))}catch{}}
const GUEST_PROGRESS_KEY='yupikx-guest-progress-v1';
const YX_NOTIFY_KEY='yupikx-mobile-series-notifications-v1';
function readMobileSubscriptions(){try{return JSON.parse(localStorage.getItem(YX_NOTIFY_KEY)||'{}')||{}}catch{return {}}}
function writeMobileSubscriptions(value){try{localStorage.setItem(YX_NOTIFY_KEY,JSON.stringify(value))}catch{}}
async function requestLocalNotificationPermission(){const plugin=window.Capacitor?.Plugins?.LocalNotifications;if(!plugin)return false;try{await plugin.createChannel?.({id:'yupikx-new-episodes',name:'Новые серии Yupikx',description:'Уведомления о новых сериях',importance:4,sound:'default',vibration:true});let p=await plugin.checkPermissions();if(p.display!=='granted')p=await plugin.requestPermissions();return p.display==='granted'}catch{return false}}
async function notifyMobileSeries(title,body,id){const plugin=window.Capacitor?.Plugins?.LocalNotifications;if(!plugin)return;const allowed=await requestLocalNotificationPermission();if(!allowed)return;try{await plugin.schedule({notifications:[{id:Number(id)%2147483000||1,title:String(title||'Новая серия в Yupikx').slice(0,80),body:String(body||'Новая серия уже доступна.').slice(0,180),schedule:{at:new Date(Date.now()+1200)},smallIcon:'ic_stat_icon_config_sample',channelId:'yupikx-new-episodes'}]})}catch(e){console.warn('Local notification failed:',e)}}
async function syncMobileSeriesNotifications(){if(!isYupikxMobileApp||document.hidden||!navigator.onLine)return;const subs=readMobileSubscriptions();for(const [id,sub] of Object.entries(subs)){try{const d=await api('/api/series/'+encodeURIComponent(sub.slug));const episodes=(d.episodes||[]).filter(x=>x.published!==false);const newest=episodes.reduce((m,x)=>Math.max(m,Number(x.id)||0),0);if(newest>Number(sub.lastEpisodeId||0)){const ep=episodes.find(x=>Number(x.id)===newest);if(Number(sub.lastEpisodeId||0)>0)await notifyMobileSeries(sub.title||d.series?.title,ep?.title||'Добавлена новая серия',newest);subs[id]={...sub,title:d.series?.title||sub.title,lastEpisodeId:newest};}}catch(e){console.info('New episode check skipped:',sub.slug,e.message)}}writeMobileSubscriptions(subs)}

function readGuestProgress(){try{return JSON.parse(localStorage.getItem(GUEST_PROGRESS_KEY)||'{}')||{}}catch{return {}}}
function saveGuestProgress(id,data){try{const all=readGuestProgress();all[String(id)]={...data,saved_at:Date.now()};localStorage.setItem(GUEST_PROGRESS_KEY,JSON.stringify(all))}catch{}}
favorites=isYupikxMobileApp?readFavorites():new Set();
function rememberSeries(series){const next=[{id:Number(series.id),at:Date.now()},...readHistory().filter(x=>String(x.id)!==String(series.id))].slice(0,30);saveHistory(next);renderContinue()}
function historySeries(){const byId=new Map(allSeries.map(s=>[String(s.id),s]));return readHistory().map(x=>byId.get(String(x.id))).filter(Boolean)}
function relativeTime(ts){const mins=Math.max(0,Math.floor((Date.now()-Number(ts||Date.now()))/60000));if(mins<1)return 'только что';if(mins<60)return mins+' мин. назад';const hours=Math.floor(mins/60);if(hours<24)return hours+' ч. назад';return Math.floor(hours/24)+' дн. назад'}
function continueCard(s,entry){const age=Math.max(0,Date.now()-Number(entry.at||Date.now()));const activity=Math.max(12,100-Math.min(88,Math.round(age/3600000*2)));const fav=favorites.has(Number(s.id));const detail=entry.episode_title?'Последняя серия: '+escapeHtml(entry.episode_title):'Открыто '+relativeTime(entry.at);return '<article class="series-card continue-card" data-id="'+s.id+'"><div class="poster">'+poster(s)+'<span class="continue-chip">НЕДАВНО</span><button class="favorite-btn'+(fav?' is-favorite':'')+'" data-fav="'+s.id+'" aria-label="'+(fav?'Убрать из избранного':'Добавить в избранное')+'" aria-pressed="'+fav+'">'+icon('heart')+'</button></div><div class="card-meta"><h3>'+escapeHtml(s.title)+'</h3><p>'+detail+'</p><div class="activity-track" role="img" aria-label="Недавняя активность"><i style="width:'+activity+'%"></i></div></div></article>'}
async function renderContinue(){const el=$('#continueGrid');if(!el)return;const byId=new Map(allSeries.map(s=>[String(s.id),s]));let entries=[];try{const d=await api('/api/progress');entries=(d.progress||[]).map(p=>({series:byId.get(String(p.series_id)),entry:{at:new Date(p.last_requested_at||p.updated_at).getTime(),episode_title:p.episode_title,episode_number:p.episode_number}})).filter(x=>x.series)}catch{}if(!entries.length)entries=readHistory().map(x=>({entry:x,series:byId.get(String(x.id))})).filter(x=>x.series);entries=entries.slice(0,5);el.innerHTML=entries.length?entries.map(x=>continueCard(x.series,x.entry)).join(''):'<div class="empty-state">Откройте карточку или запросите серию — она появится здесь.</div>';bindCards()}
function renderHistory(){const el=$('#historyGrid');if(!el)return;const list=historySeries();el.innerHTML=list.length?list.map(card).join(''):'<div class="empty-state">История пока пуста. Откройте фильм или сериал, чтобы добавить его сюда.</div>';bindCards()}
function renderSpotlight(selected){
  const candidates=allSeries.filter(x=>x&&x.title&&(x.banner_url||x.poster_url));
  const s=selected||candidates.find(x=>x.featured)||candidates[0];
  if(!s)return;
  spotlightCurrentId=String(s.id);
  const title=$('#spotlightTitle'),desc=$('#spotlightDescription'),meta=$('#spotlightMeta'),img=$('#spotlightImage'),btn=$('#spotlightOpen');
  if(title)title.textContent=s.title;
  if(desc)desc.textContent=s.description||'Откройте эту историю в библиотеке Yupikx.';
  if(meta)meta.textContent=[s.year||'YUPIKX SELECTION',(s.genres||[]).slice(0,2).join(' · ')].filter(Boolean).join('  /  ');
  if(img){img.dataset.posterSlug=s.slug||'';img.src=assetUrl(s.banner_url||s.poster_url||(isYupikxMobileApp&&s.poster_source_url?posterProxyUrl(s):''));img.alt='Постер '+s.title}
  if(btn)btn.dataset.seriesId=s.id;
  startSpotlightRotation();
  startSpotlightPreview();
}
function startSpotlightPreview(){
  if(spotlightPreviewTimer)return;
  spotlightPreviewTimer=window.setInterval(()=>{
    const root=$('#spotlightPreview');
    if(!root||currentView!=='home'||document.hidden)return;
    const items=allSeries.filter(x=>x&&x.title&&(x.poster_url||x.banner_url));
    if(!items.length)return;
    const cards=[...root.querySelectorAll('.spotlight-preview-card')];
    const item=items[spotlightPreviewIndex%items.length];
    spotlightPreviewIndex=(spotlightPreviewIndex+1)%items.length;
    const card=cards.shift();
    if(!card)return;
    const img=card.querySelector('img'),label=card.querySelector('span');
    card.classList.add('is-entering');
    if(img){img.dataset.posterSlug=item.slug||'';img.src=assetUrl(item.poster_url||item.banner_url||'');img.alt=''}
    if(label)label.textContent=item.title;
    root.appendChild(card);
    window.requestAnimationFrame(()=>card.classList.remove('is-entering'));
  },500);
}
function startSpotlightRotation(){
  if(spotlightTimer||allSeries.length<2)return;
  spotlightTimer=window.setInterval(()=>{
    const section=$('#spotlight');
    if(!section||section.hidden||currentView!=='home'||document.hidden||section.matches(':hover')||section.contains(document.activeElement))return;
    const pool=allSeries.filter(x=>x&&x.title&&(x.banner_url||x.poster_url)&&String(x.id)!==spotlightCurrentId);
    if(!pool.length)return;
    const next=pool[Math.floor(Math.random()*pool.length)];
    const source=next.banner_url||next.poster_url;
    const preload=new Image();
    preload.onload=()=>{
      if(section.hidden||currentView!=='home')return;
      section.classList.add('is-changing');
      window.setTimeout(()=>{
        renderSpotlight(next);
        window.requestAnimationFrame(()=>section.classList.remove('is-changing'));
      },220);
    };
    preload.onerror=()=>{
      section.classList.add('is-changing');
      window.setTimeout(()=>{
        renderSpotlight(next);
        window.requestAnimationFrame(()=>section.classList.remove('is-changing'));
      },220);
    };
    preload.src=assetUrl(source);
  },5000);
}
const icons = {
home:'<path d="M3 10.5 12 3l9 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-4v-6h-7v6h-4A1.5 1.5 0 0 1 3 19.5z"/><path d="M9 21v-7h6v7"/>',
clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
grid:'<rect x="3" y="3" width="8" height="8" rx=".8"/><rect x="13" y="3" width="8" height="8" rx=".8"/><rect x="3" y="13" width="8" height="8" rx=".8"/><rect x="13" y="13" width="8" height="8" rx=".8"/><path d="M6 6h2m8 0h2m-12 8h2m8 0h2"/>',
book:'<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 5.5v15.2M8 7h8m-8 4h8"/>',
heart:'<path d="M20.6 8.8c0 5.1-8.6 10.1-8.6 10.1S3.4 13.9 3.4 8.8A4.6 4.6 0 0 1 12 6.2a4.6 4.6 0 0 1 8.6 2.6Z"/><path d="m18.5 3 .7 1.7 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
sun:'<circle cx="12" cy="12" r="3.8"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4"/>',
search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/><path d="M8 10.5h5"/>',
send:'<path d="m21.5 2.5-7 19-3.8-8.2-8.2-3.8z"/><path d="M21.5 2.5 10.7 13.3"/>',
play:'<path d="M7 4.8a1 1 0 0 1 1.5-.86l10.8 7.2a1 1 0 0 1 0 1.66l-10.8 7.2A1 1 0 0 1 7 19.14z"/><path d="M4 7v10"/>',
sparkles:'<path d="m12 2.5 2.1 6.4 6.4 2.1-6.4 2.1-2.1 6.4-2.1-6.4-6.4-2.1 6.4-2.1z"/><path d="m19 15.5.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/>',
moon:'<path d="M20.7 15.2A8.6 8.6 0 0 1 8.8 3.3 8.7 8.7 0 1 0 20.7 15.2Z"/><path d="m16.5 4 .6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z"/>',
shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
star:'<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h2m4 0h2m-8 3h2"/>',
megaphone:'<path d="m3 11 18-6v14L3 13z"/><path d="M7 14 9 21h4l-2-6M21 10l2-1m-2 5 2 1"/>',
message:'<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/>',
users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
shuffle:'<path d="m18 14 4 4-4 4"/><path d="M2 18h2.5a5 5 0 0 0 4-2l7-10a5 5 0 0 1 4-2H22"/><path d="m18 2 4 4-4 4"/><path d="M2 6h2.5a5 5 0 0 1 4 2l1 1.5M14 14.5l1.5 2A5 5 0 0 0 19.5 19H22"/>',
download:'<path d="M12 3v12m-5-5 5 5 5-5"/><path d="M5 19h14"/>',
 wheel:'<circle cx="12" cy="13" r="8.5"/><circle cx="12" cy="13" r="2.1"/><path d="M12 4.5V10.9M19.36 8.75l-5.55 3.2M19.36 17.25l-5.55-3.2M12 21.5v-6.4M4.64 17.25l5.55-3.2M4.64 8.75l5.55 3.2M9 2.5h6M12 2.5v2"/>',
playControl:'<path d="M8 5.5a1 1 0 0 1 1.52-.85l9.2 5.65a2 2 0 0 1 0 3.4l-9.2 5.65A1 1 0 0 1 8 18.5z"/>',
pauseControl:'<path d="M8 5v14M16 5v14"/>',
volumeControl:'<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15 9a5 5 0 0 1 0 6M18 6a9 9 0 0 1 0 12"/>',
muteControl:'<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 5 6m0-6-5 6"/>',
expandControl:'<path d="M8 3H3v5M16 3h5v5M3 16v5h5m13-5v5h-5"/>',
compressControl:'<path d="M8 3v5H3m13-5v5h5M3 16h5v5m13-5h-5v5"/>',
};

const CAST_DATA={"attack-on-titan":[["Yuki Kaji","Эрен Йегер"],["Yui Ishikawa","Микаса Аккерман"],["Marina Inoue","Армин Арлерт"],["Hiroshi Kamiya","Леви Аккерман"],["Daisuke Ono","Эрвин Смит"]],"tower-of-god":[["Taichi Ichikawa","Двадцать Пятый Баам"],["Saori Hayami","Рэйчел"],["Nobuhiko Okamoto","Кун Агеро Агнис"],["Kenta Miyake","Рак Рейсрасер"],["Rie Suegara","Эндорси Джахад"]],"berserk":[["Nobutoshi Canna","Гатс"],["Toshiyuki Morikawa","Гриффит"],["Yuko Miyamura","Каска"],["Akio Otsuka","Черепаший рыцарь"],["Unsho Ishizuka","Зодд"]],"bleach":[["Masakazu Morita","Ичиго Куросаки"],["Fumiko Orikasa","Рукия Кучики"],["Noriaki Sugiyama","Урю Исида"],["Hiroki Yasumoto","Ясутору Садо"],["Kentaro Ito","Рэндзи Абарай"]],"classroom-of-the-elite":[["Shoya Chiba","Киётака Аянокодзи"],["Akari Kito","Судзунэ Хорикита"],["Yurika Kubo","Кикё Кусида"],["Rina Hidaka","Арису Сакаянаги"],["Konomi Kohara","Хиёри Сиина"]],"cyberpunk-edgerunners":[["Aoi Yuki","Люси"],["Kenn","Дэвид Мартинес"],["Hiroki Touchi","Мэйн"],["Michiko Kaiden","Дорио"],["Takako Honda","Киви"]],"tonikaku-kawaii":[["Junya Enoki","Наса Юдзаки"],["Akari Kito","Цукаса Юдзаки"],["Yū Serizawa","Канаме Араисугава"],["Sumire Uesaka","Ая Арисугава"],["Konomi Kohara","Тиёри Усимия"]],"loki":[["Tom Hiddleston","Локи"],["Owen Wilson","Мобиус М. Мобиус"],["Sophia Di Martino","Сильвия"],["Gugu Mbatha-Raw","Равонна Ренслейер"],["Wunmi Mosaku","Охотник B-15"],["Jonathan Majors","Тот, Кто Остаётся / Виктор Таймли"]],"tsukimichi-moonlit-fantasy":[["Natsuki Hanae","Макото Мисуми"],["Ayane Sakura","Томоэ"],["Akari Kito","Мио"],["Saori Hayami","Эмма"],["Shinpachi Tsuji","Берен"]],"маг-целитель-новый-старт":[["Yuuya Hozumi","Кэяру"],["Ayano Shibuya","Флэр"],["Shizuka Ishigami","Сэцуна"],["Natsumi Takamori","Ив"],["Minami Tsuda","Норн"]],"jujutsu-kaisen":[["Junya Enoki","Юдзи Итадори"],["Yuma Uchida","Мэгуми Фусигуро"],["Asami Seto","Нобара Кугисаки"],["Yuichi Nakamura","Сатору Годзё"],["Junichi Suwabe","Рёмен Сукуна"]],"darling-in-the-franxx":[["Yuto Uemura","Хиро"],["Haruka Tomatsu","Зеро Ту"],["Kana Ichinose","Ичиго"],["M・A・O","Икуно"],["Kenyu Horiuchi","Доктор Франкс"]],"kusuriya-no-hitorigoto":[["Aoi Yuki","Маомао"],["Takeo Otsuka","Дзинси"],["Katsuyuki Konishi","Гаошун"],["Atsumi Tanezaki","Гёкуё"],["Mitsuaki Kanuka","Лихаку"]],"my-hero-academia":[["Daiki Yamashita","Идзуку Мидория"],["Nobuhiko Okamoto","Кацуки Бакуго"],["Kenta Miyake","Тосинори Яги / Всемогущий"],["Ayane Sakura","Очако Урарака"],["Kaito Ishikawa","Тэнъя Иида"]],"shikimoris-not-just-a-cutie":[["Saori Onishi","Митсуми Сикимори"],["Shuichiro Umeda","Ю Изуми"],["Misato Matsuoka","Кё Нэкодзаки"],["Rina Hidaka","Юи Хатимура"],["Nobuhiko Okamoto","Сю Инуцука"]],"the-promised-neverland":[["Sumire Morohoshi","Эмма"],["Maaya Uchida","Норман"],["Mariya Ise","Рэй"],["Shinei Ueki","Дон"],["Lynn","Гильда"]],"solo-leveling":[["Taito Ban","Сон Джин-у"],["Genta Nakamura","Ю Джин-хо"],["Reina Ueda","Ча Хэ-ин"],["Hiroki Touchi","Пэк Юн-хо"],["Daisuke Hirakawa","Чхве Джон-ин"]],"owari-no-seraph":[["Miyu Irino","Юитиро Хякуя"],["Kensho Ono","Микаэла Хякуя"],["Saori Hayami","Синоа Хиираги"],["Yuka Iguchi","Мицуба Сангу"],["Tatsuhisa Suzuki","Синъя Хиираги"]],"frieren-beyond-journeys-end":[["Atsumi Tanezaki","Фрирен"],["Kana Ichinose","Ферн"],["Chiaki Kobayashi","Штарк"],["Nobuhiko Okamoto","Химмель"],["Hiroki Tochi","Хайтер"]],"your-name-2016":[["Ryunosuke Kamiki","Таки Татибана"],["Mone Kamishiraishi","Мицуха Миямидзу"],["Masami Nagasawa","Мики Окуда"],["Etsuko Ichihara","Хитоha Миямидзу"],["Ryo Narita","Кацухико Тэра"]],"death-note-2006":[["Mamoru Miyano","Лайт Ягами"],["Kappei Yamaguchi","L"],["Aya Hirano","Миса Аманэ"],["Shido Nakamura","Рюк"],["Kimiko Saito","Рэм"]],"akame-ga-kill":[["Sora Amamiya","Акаме"],["Yukari Tamura","Майн"],["Soma Saito","Тацуми"],["Yuu Asakawa","Леоне"],["Yoshitsugu Matsuoka","Рабак"]],"tonikaku-kawaii-high-school-days":[["Junya Enoki","Наса Юдзаки"],["Akari Kito","Цукаса Юдзаки"],["Yū Serizawa","Канаме Араисугава"],["Sumire Uesaka","Ая Арисугава"],["Konomi Kohara","Тиёри Усимия"]],"spirited-away":[["Rumi Hiiragi","Тихиро Огино"],["Miyu Irino","Хаку"],["Mari Natsuki","Юбаба / Дзэниба"],["Bunta Sugawara","Камадзи"],["Takashi Naito","Акио Огино"]],"a-silent-voice-2016":[["Miyu Irino","Сёя Исида"],["Saori Hayami","Сёко Нисимия"],["Aoi Yuki","Юдзуру Нисимия"],["Kensho Ono","Томохиро Нагатсука"],["Yuki Kaneko","Наока Уэно"]],"horimiya":[["Haruka Tomatsu","Кёко Хори"],["Koki Uchiyama","Идзуми Миямура"],["Seiichiro Yamashita","Тору Исикава"],["Yurie Kozakai","Юки Ёсикава"],["Momo Asakura","Рэмми Аясэ"]],"black-clover":[["Gakuto Kajiwara","Аста"],["Nobunaga Shimazaki","Юно"],["Kana Yuuki","Ноэль Сильва"],["Junichi Suwabe","Ями Сукэхиро"],["Kenichiro Matsuda","Гордон Агриппа"]],"the-mentalist":[["Simon Baker","Патрик Джейн"],["Robin Tunney","Тереза Лисбон"],["Tim Kang","Кимбалл Чо"],["Owain Yeoman","Уэйн Ригсби"],["Amanda Righetti","Грейс Ван Пелт"]],"gravity-falls":[["Jason Ritter","Диппер Пайнс"],["Kristen Schaal","Мэйбл Пайнс"],["Alex Hirsch","Стэнфорд / Стэнли Пайнс, Зус и Билл Шифр"],["Linda Cardellini","Венди Кордрой"],["J.K. Simmons","Форд Пайнс"]],"ledi-bag-i-super-kot":[["Cristina Vee","Маринетт Дюпэн-Чэн / Леди Баг"],["Bryce Papenbrook","Адриан Агрест / Супер-Кот"],["Keith Silverstein","Габриэль Агрест / Бражник"],["Mela Lee","Тикки"],["Carrie Keranen","Алия Сезер"]],"металл-фемели":[["","Официальный список актёров озвучки пока не подтверждён"]],"avengers-doomsday":[["Robert Downey Jr.","Доктор Дум"],["Chris Hemsworth","Тор"],["Vanessa Kirby","Сью Шторм / Невидимая леди"],["Anthony Mackie","Сэм Уилсон / Капитан Америка"],["Sebastian Stan","Баки Барнс"],["Pedro Pascal","Рид Ричардс"]],"it-welcome-to-derry":[["Taylour Paige","Шарлотта Хэнлон"],["Jovan Adepo","Лерой Хэнлон"],["Chris Chalk","Дик Хэллоранн"],["James Remar","Генерал Шоу"],["Stephen Rider","Хэнк Гроган"],["Bill Skarsgård","Пеннивайз"]],"weak-hero":[["Park Ji-hoon","Ён Щи-ын"],["Choi Hyun-wook","Ан Су-хо"],["Hong Kyung","О Бом-сок"],["Lee Yeon","Ён-и"],["Shin Seung-ho","Чон Сок-тэ"]],"wednesday":[["Jenna Ortega","Уэнсдей Аддамс"],["Emma Myers","Энид Синклер"],["Hunter Doohan","Тайлер Галпин"],["Joy Sunday","Бьянка Барклей"],["Catherine Zeta-Jones","Мортиша Аддамс"],["Luis Guzmán","Гомес Аддамс"]],"spider-man":[["Tobey Maguire","Питер Паркер / Человек-паук"],["Kirsten Dunst","Мэри Джейн Уотсон"],["Willem Dafoe","Норман Озборн / Зелёный гоблин"],["James Franco","Гарри Озборн"],["Rosemary Harris","Мэй Паркер"]],"harry-potter":[["Daniel Radcliffe","Гарри Поттер"],["Rupert Grint","Рон Уизли"],["Emma Watson","Гермиона Грейнджер"],["Alan Rickman","Северус Снейп"],["Robbie Coltrane","Рубеус Хагрид"],["Maggie Smith","Минерва Макгонагалл"]],"home-alone":[["Macaulay Culkin","Кевин Маккаллистер"],["Joe Pesci","Гарри Лайм"],["Daniel Stern","Марв Мёрчинс"],["Catherine O’Hara","Кейт Маккаллистер"],["John Heard","Питер Маккаллистер"]],"coco":[["Anthony Gonzalez","Мигель Ривера"],["Gael García Bernal","Гектор"],["Benjamin Bratt","Эрнесто де ла Крус"],["Alanna Ubach","Мама Имельда"],["Renée Victor","Абуэлита"],["Edward James Olmos","Чичаррон"]],"coraline":[["Dakota Fanning","Коралина Джонс"],["Teri Hatcher","Другая мама / Мел Джонс"],["John Hodgman","Чарли Джонс"],["Keith David","Кот"],["Jennifer Saunders","Мисс Спинк"],["Dawn French","Мисс Форсибл"]],"all-of-us-are-dead":[["Park Ji-hu","Нам Он-джо"],["Yoon Chan-young","Ли Чхон-сан"],["Cho Yi-hyun","Чхве Нам-ра"],["Lomon","Ли Су-хёк"],["Yoo In-soo","Юн Гви-нам"]],"monkart":[["Kim Chaeha","Джин"],["Kwon Ji-ae","Драка"],["Lee Bo-hui","Принцесса Сена"],["Hong Bum-ki","Монча"],["Hong So-yeong","Куби"],["Yeo Min-jung","Майкл Уайт"],["Kim Eun-a","Робин Уайт"]],"big-hero-6":[["Ryan Potter","Хиро Хамада"],["Scott Adsit","Бэймакс"],["Daniel Henney","Тадаши Хамада"],["Jamie Chung","Гого Томаго"],["Genesis Rodriguez","Хани Лемон"],["Damon Wayans Jr.","Васаби"],["T.J. Miller","Фред"],["Maya Rudolph","Тётя Кэсс"],["James Cromwell","Профессор Роберт Каллаган"],["Alan Tudyk","Алистэр Крэй"]],"klaus":[["Jason Schwartzman","Йеспер Йоханссон"],["J.K. Simmons","Клаус"],["Rashida Jones","Альва"],["Joan Cusack","Миссис Крам"],["Will Sasso","Мистер Эллингбоу"],["Norm Macdonald","Могенс"],["Neda Margrethe Labba","Маргу"]],"grinch":[["Benedict Cumberbatch","Гринч (анимация, 2018)"],["Cameron Seely","Синди Лу (анимация, 2018)"],["Rashida Jones","Донна Лу (анимация, 2018)"],["Kenan Thompson","Мистер Бриклбаум (анимация, 2018)"],["Angela Lansbury","Мэр МакГеркл (анимация, 2018)"],["Pharrell Williams","Рассказчик (анимация, 2018)"],["Jim Carrey","Гринч (фильм, 2000)"],["Taylor Momsen","Синди Лу (фильм, 2000)"],["Jeffrey Tambor","Мэр Августус МэйХу (фильм, 2000)"],["Christine Baranski","Марта Мэй Уовье (фильм, 2000)"],["Molly Shannon","Бетти Лу (фильм, 2000)"],["Bill Irwin","Лу Лу (фильм, 2000)"],["Anthony Hopkins","Рассказчик (фильм, 2000)"]],"corpse-bride":[["Johnny Depp","Виктор Ван Дорт"],["Helena Bonham Carter","Эмили — Труп невесты"],["Emily Watson","Виктория Эверглот"],["Tracey Ullman","Нелл Ван Дорт / Хильдегарда"],["Paul Whitehouse","Уильям Ван Дорт / Мэйхью"],["Joanna Lumley","Модлин Эверглот"],["Albert Finney","Финис Эверглот"],["Richard E. Grant","Баркис Биттерн"],["Christopher Lee","Пастор Гэлсвеллс"]],"shawshank-redemption":[["Tim Robbins","Энди Дюфрейн"],["Morgan Freeman","Эллис «Ред» Реддинг"],["Bob Gunton","Сэмюэл Нортон"],["William Sadler","Хейвуд"],["Clancy Brown","капитан Байрон Хэдли"],["Gil Bellows","Томми Уильямс"],["James Whitmore","Брукс Хэтлен"]],"to-your-eternity":[["Reiji Kawashima","Фуши"],["Rie Hikisaka","Марч"],["Aya Uchida","Парона"],["Mitsuki Saiga","Хаясэ"],["Kenjiro Tsuda","Наблюдатель"],["Rikako Aikawa","Пиора"]],"tokyo-revengers":[["Yuuki Shin","Такэмити Ханагаки"],["Yuu Hayashi","Мандзиро Сано / Майки"],["Tatsuhisa Suzuki","Кэн Рюгудзи / Дракен (1 сезон)"],["Masaya Fukunishi","Кэн Рюгудзи / Дракен (со 2 сезона)"],["Azumi Waki","Хината Тачибана"],["Ryota Osaka","Наото Тачибана"],["Shou Karino","Чифую Мацуно"],["Yoshitsugu Matsuoka","Такасэ Мицуя"],["Tasuku Hatanaka","Хаккай Шиба"],["Natsuki Hanae","Хадзимэ Коконои"],["Junya Enoki","Сэйсю Инуи"],["Takuya Eguchi","Сюдзи Ханма"],["Shoutaro Morikubo","Тэтта Кисаки"]]};
function renderCast(series){
  const cast=CAST_DATA[series.slug];
  const animeSlugs=new Set(['monkart','attack-on-titan','tower-of-god','berserk','bleach','classroom-of-the-elite','cyberpunk-edgerunners','tonikaku-kawaii','tsukimichi-moonlit-fantasy','маг-целитель-новый-старт','jujutsu-kaisen','darling-in-the-franxx','kusuriya-no-hitorigoto','my-hero-academia','shikimoris-not-just-a-cutie','the-promised-neverland','solo-leveling','owari-no-seraph','frieren-beyond-journeys-end','your-name-2016','death-note-2006','akame-ga-kill','tonikaku-kawaii-high-school-days','spirited-away','a-silent-voice-2016','horimiya','black-clover','to-your-eternity','tokyo-revengers']);
  const customCastLabels={monkart:'ОРИГИНАЛЬНАЯ КОРЕЙСКАЯ ОЗВУЧКА',grinch:'ОРИГИНАЛЬНЫЕ АКТЁРЫ И ОЗВУЧКА (2018 / 2000)', 'big-hero-6':'ОРИГИНАЛЬНАЯ АНГЛИЙСКАЯ ОЗВУЧКА', klaus:'ОРИГИНАЛЬНАЯ АНГЛИЙСКАЯ ОЗВУЧКА', 'shawshank-redemption':'ОРИГИНАЛЬНЫЙ АКТЁРСКИЙ СОСТАВ'};
  const label=customCastLabels[series.slug]||(animeSlugs.has(series.slug)?'ОРИГИНАЛЬНАЯ ЯПОНСКАЯ ОЗВУЧКА':'ОРИГИНАЛЬНЫЙ АКТЁРСКИЙ СОСТАВ');
  const items=Array.isArray(cast)?cast:[];
  const rows=items.filter(x=>x[0]).map(([actor,role])=>'<article class="cast-card"><div class="cast-avatar">'+escapeHtml(actor.split(/\s+/).map(x=>x[0]).slice(0,2).join(''))+'</div><div class="cast-copy"><b>'+escapeHtml(actor)+'</b><span>'+escapeHtml(role)+'</span></div></article>').join('');
  const note=items.some(x=>!x[0])?'<p class="cast-note">'+escapeHtml(items.find(x=>!x[0])[1])+'</p>':'';
  return '<section class="cast-section"><div class="cast-section-head"><div><div class="eyebrow muted">YUPIKX / CAST</div><h2>Актёрский состав</h2></div><span class="cast-count">'+items.filter(x=>x[0]).length+' участников</span></div><div class="cast-label">'+label+'</div>'+(rows?'<div class="cast-grid">'+rows+'</div>':'<p class="cast-note">Список актёров пока уточняется.</p>')+note+'</section>';
}
function icon(name){return '<svg viewBox="0 0 24 24" aria-hidden="true">'+(icons[name]||icons.grid)+'</svg>'}
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
tg?.ready(); tg?.expand();

/* Open the Mini App directly. Age-restricted catalog access remains enforced by the server. */
document.body.classList.remove('yx-terms-open');
$('#yxTerms')?.remove();

function toast(msg){const el=$('#toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2400)}
// Universal fallback for failed remote artwork (cards, search, spotlight and random picker).
// In the standalone app, API-relative poster paths must resolve against the Render API host.
function assetUrl(value){const url=String(value||'').trim();if(!url)return '';if(isYupikxMobileApp&&url.startsWith('/api/'))return new URL(url,API_BASE).href;return url}
function posterProxyUrl(series){return isYupikxMobileApp&&series?.slug?new URL('/api/poster/'+encodeURIComponent(series.slug),API_BASE).href:'/api/poster/'+encodeURIComponent(series?.slug||'')}
document.addEventListener('error',event=>{
  const img=event.target;
  if(!img||img.tagName!=='IMG'||img.dataset.yxFallback==='1')return;
  if(isYupikxMobileApp&&img.dataset.posterSlug&&!img.dataset.yxProxyAttempted&&!String(img.src||'').includes('/api/poster/')){
    img.dataset.yxProxyAttempted='1';img.src=posterProxyUrl({slug:img.dataset.posterSlug});return;
  }
  img.dataset.yxFallback='1';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#29212c"/><stop offset="1" stop-color="#111018"/></linearGradient></defs><rect width="400" height="600" fill="url(#g)"/><circle cx="200" cy="230" r="112" fill="none" stroke="#d7b77a" stroke-opacity=".24" stroke-width="2"/><text x="200" y="260" text-anchor="middle" fill="#e6c98e" font-family="Arial,sans-serif" font-size="92" font-weight="700">Y.</text><text x="200" y="390" text-anchor="middle" fill="#d8c9b1" font-family="Arial,sans-serif" font-size="19" letter-spacing="5">YUPIKX LIBRARY</text><text x="200" y="425" text-anchor="middle" fill="#887d8b" font-family="Arial,sans-serif" font-size="12" letter-spacing="3">POSTER UNAVAILABLE</text></svg>';
  img.src='data:image/svg+xml;charset=UTF-8,'+encodeURIComponent(svg);
},true);
function poster(s){const source=s.poster_url||(isYupikxMobileApp&&s.poster_source_url?posterProxyUrl(s):'');return source?'<img loading="lazy" decoding="async" fetchpriority="low" data-poster-slug="'+escapeHtml(s.slug||'')+'" src="'+escapeHtml(assetUrl(source))+'" alt="Постер '+escapeHtml(s.title||'')+'">':'<div class="poster-placeholder">Y</div>'}
function escapeHtml(v=''){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function statusLabel(value){const key=String(value||'').trim().toLowerCase();const labels={completed:'ЗАВЕРШЁН',complete:'ЗАВЕРШЁН',finished:'ЗАВЕРШЁН',ongoing:'ВЫХОДИТ',published:'В КАТАЛОГЕ',collection:'ФРАНШИЗА','скоро':'СКОРО','returning series':'ВЫХОДИТ','in production':'В ПРОИЗВОДСТВЕ',ended:'ЗАВЕРШЁН',canceled:'ЗАКРЫТ'};return labels[key]||String(value||'КОЛЛЕКЦИЯ').toUpperCase()}
function isExtremeHorror(s){return /^ад каннибалов(?:\s*[23])?$/i.test(String(s.title||'').trim())||/^cannibal-holocaust(?:-[23])?$/i.test(String(s.slug||''));}
function extremeHorrorMark(s){return isExtremeHorror(s)?'<div class="extreme-horror-mark" title="Extreme Horror"><span class="extreme-horror-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 2.8 14.3 9l6.2 3-6.2 3L12 21.2 9.7 15 3.5 12l6.2-3L12 2.8Z" stroke="currentColor" stroke-width="1.5"/><path d="M12 8v5m0 3h.01" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span><span>EXTREME HORROR</span></div>':''}
function card(s){const tag=s.catalog_badge_label?'<span class="catalog-card-tag tag-'+escapeHtml(s.catalog_badge_color||'gold')+'">'+escapeHtml(s.catalog_badge_label)+'</span>':'';const ageTag=Number(s.min_age||0)>=16?'<span class="catalog-card-tag tag-red">16+</span>':'';const isFav=favorites.has(Number(s.id));return '<article class="series-card'+(s.slug==='home-alone'?' home-alone-card':'')+'" data-id="'+s.id+'"><div class="poster">'+poster(s)+'<span class="poster-badge">'+escapeHtml(statusLabel(s.status))+'</span>'+ageTag+tag+'<button class="favorite-btn'+(isFav?' is-favorite':'')+'" data-fav="'+s.id+'" aria-label="'+(isFav?'Убрать из избранного':'Добавить в избранное')+'" aria-pressed="'+isFav+'">'+icon('heart')+'</button></div>'+extremeHorrorMark(s)+'<div class="card-meta"><h3>'+escapeHtml(s.title)+'</h3><p>'+[s.year||'',(s.genres||[]).slice(0,2).join(' · ')].filter(Boolean).join('  /  ')+'</p></div></article>'}
const apiCache=new Map(),apiInflight=new Map();
function apiCacheTtl(url){
  if(url==='/api/catalog')return 0;
  if(url.startsWith('/api/progress'))return 20000;
  if(url==='/api/favorites')return 30000;
  if(url==='/api/releases')return 60000;
  if(url==='/api/requests')return 15000;
  if(url==='/api/community')return 10000;
  if(url.startsWith('/api/series/'))return 60000;
  return 0;
}
async function api(url,opts={}){
  const currentInitData=window.Telegram?.WebApp?.initData||initData;
  const method=String(opts.method||'GET').toUpperCase();
  const cacheable=method==='GET';
  const ttl=cacheable?apiCacheTtl(url):0;
  const key=method+'|'+url+'|'+currentInitData;
  if(cacheable&&ttl){const hit=apiCache.get(key);if(hit&&hit.expires>Date.now())return hit.data;const pending=apiInflight.get(key);if(pending)return pending}
  const request=(async()=>{
    const headers={'Content-Type':'application/json','X-Telegram-Init-Data':currentInitData,...(isYupikxMobileApp?{'X-Yupikx-Mobile-App':'1'}:{}),...opts.headers};const targetUrl=isYupikxMobileApp?new URL(url,API_BASE).href:url;const r=await fetch(targetUrl,{...opts,headers});
    if(!r.ok){let e={};try{e=await r.json()}catch{}const err=new Error(e.error||'Не удалось выполнить запрос');err.status=r.status;err.payload=e;throw err}
    const data=await r.json();
    if(cacheable&&ttl)apiCache.set(key,{data,expires:Date.now()+ttl});
    else if(!cacheable){apiCache.clear();apiInflight.clear()}
    return data;
  })();
  if(cacheable&&ttl)apiInflight.set(key,request);
  try{return await request}finally{if(apiInflight.get(key)===request)apiInflight.delete(key)}
}
async function waitForTelegramBridge(timeout=8000){if(isYupikxMobileApp){tg=window.Telegram?.WebApp||null;initData=tg?.initData||'';return true;}const started=Date.now();while(!window.Telegram?.WebApp?.initData&&Date.now()-started<timeout)await new Promise(resolve=>setTimeout(resolve,50));tg=window.Telegram?.WebApp||tg;initData=tg?.initData||initData;tg?.ready?.();tg?.expand?.();return !!initData;}
async function load(){const count=$('#heroCount'),spotlight=$('#spotlight');if(count)count.textContent='ПОДКЛЮЧАЕМ БИБЛИОТЕКУ…';try{await waitForTelegramBridge();const data=await api('/api/catalog');allSeries=data.series||[];allCatalogs=data.catalogs||[];if(isYupikxMobileApp)try{localStorage.setItem('yupikx-offline-catalog-v1',JSON.stringify({series:allSeries,catalogs:allCatalogs,saved_at:Date.now()}))}catch{}buildSearchIndex();if(count)count.textContent=allSeries.length+' ИСТОРИЙ В КАТАЛОГЕ';if(spotlight)spotlight.hidden=!allSeries.length;render();startCatalogAutoRefresh();document.documentElement.dataset.libraryReady='true'}catch(e){if(isYupikxMobileApp){try{const cached=JSON.parse(localStorage.getItem('yupikx-offline-catalog-v1')||'null');if(cached?.series?.length){allSeries=cached.series;allCatalogs=cached.catalogs||[];buildSearchIndex();if(count)count.textContent=allSeries.length+' ИСТОРИЙ · ОФЛАЙН';if(spotlight)spotlight.hidden=!allSeries.length;render();document.documentElement.dataset.libraryReady='true';toast('Открыта сохранённая библиотека');return}}catch{}}if(e.status===403&&e.payload?.open_bot){tg?.close();return}const m=e.message||'Не удалось загрузить библиотеку.';const ch=m.match(/@([a-zA-Z0-9_]{5,32})/);if(count)count.textContent='КАТАЛОГ ВРЕМЕННО НЕДОСТУПЕН';if(spotlight)spotlight.hidden=true;const retry='<button type="button" class="catalog-retry" id="catalogRetry">Повторить загрузку</button>';$('#featuredGrid').innerHTML=e.message.includes('подпишитесь на канал')?'<div class="empty-state"><h2>🔒 Нужна подписка</h2><p>'+escapeHtml(m)+'</p><a class="primary-btn" href="https://t.me/'+(ch?ch[1]:'ShriftoGrammer')+'" target="_blank" rel="noopener">Подписаться на канал</a><button type="button" onclick="location.reload()">Проверить подписку</button></div>':'<div class="empty-state catalog-load-error"><h2>Не удалось загрузить каталог</h2><p>'+escapeHtml(m)+'</p>'+retry+'</div>';$('#catalogRetry')?.addEventListener('click',()=>{const el=$('#featuredGrid');if(el)el.innerHTML='<div class="empty-state">Подключаем библиотеку…</div>';load()});console.error('Yupikx catalog load failed:',e)}}
function startCatalogAutoRefresh(){if(window.yxCatalogRefreshTimer)return;const refresh=async()=>{if(document.hidden)return;try{const data=await api('/api/catalog');const next=data.series||[],oldKey=JSON.stringify(allSeries.map(x=>[x.id,x.updated_at,x.title,x.poster_url,x.seasons]));const nextKey=JSON.stringify(next.map(x=>[x.id,x.updated_at,x.title,x.poster_url,x.seasons]));if(oldKey!==nextKey){allSeries=next;allCatalogs=data.catalogs||[];buildSearchIndex();render();toast('Каталог Yupikx обновлён')} }catch(e){console.warn('Yupikx auto-refresh:',e.message)}};window.yxCatalogRefreshTimer=setInterval(refresh,30000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})}
function render(){const librarySeries=allSeries;const visits=new Map(readHistory().map((x,i)=>[String(x.id),readHistory().length-i]));const featured=[...librarySeries].sort((a,b)=>Number(!!b.featured)-Number(!!a.featured)||(visits.get(String(b.id))||0)-(visits.get(String(a.id))||0)).slice(0,4);$('#featuredGrid').innerHTML=featured.length?featured.map(card).join(''):'<div class="empty-state">Скоро здесь появятся первые истории. Загляните немного позже!</div>';$('#latestGrid').innerHTML=[...librarySeries].sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||''))).slice(0,5).map(card).join('');renderSpotlight();renderCategoryFilters();renderCatalog();renderContinue();renderProfile();renderRecommendations();loadReleaseCalendar();animate()}
function renderRecommendations(){const el=$('#recommendationsGrid');if(!el)return;const signals=[...favorites].map(id=>allSeries.find(s=>Number(s.id)===Number(id))).concat(historySeries());const counts={};signals.forEach(s=>(s?.genres||[]).forEach(g=>counts[g]=(counts[g]||0)+1));const preferred=Object.entries(counts).sort((x,y)=>y[1]-x[1]).slice(0,3).map(x=>x[0]);let picks=allSeries.filter(s=>!signals.some(x=>String(x?.id)===String(s.id)));if(preferred.length)picks.sort((x,y)=>(y.genres||[]).filter(g=>preferred.includes(g)).length-(x.genres||[]).filter(g=>preferred.includes(g)).length||Number(!!y.featured)-Number(!!x.featured));else picks.sort((x,y)=>Number(!!y.featured)-Number(!!x.featured));picks=picks.slice(0,6);el.innerHTML=picks.length?picks.map(card).join(''):'<div class="empty-state">Добавьте истории в избранное или откройте несколько карточек — здесь появятся рекомендации.</div>';bindCards()}
async function loadReleaseCalendar(){const el=$('#releaseCalendarList');if(!el)return;try{const d=await api(isYupikxMobileApp?'/api/guest/releases':'/api/releases');const rows=d.releases||[];el.innerHTML=rows.length?rows.map(x=>'<article class="release-item"><span class="release-date"><b>'+new Date(x.release_at).toLocaleDateString('ru-RU',{day:'2-digit',month:'short'})+'</b><small>'+new Date(x.release_at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})+'</small></span><span class="release-copy"><b>'+escapeHtml(x.series_title)+'</b><small>'+escapeHtml(x.episode_title||('Серия '+x.episode_number))+' · '+(x.season_number?'Сезон '+x.season_number+' · ':'')+'Серия '+x.episode_number+'</small></span><span class="release-badge">Скоро</span></article>').join(''):'<div class="empty-state">Пока нет запланированных премьер. Новые даты появятся здесь автоматически.</div>'}catch{el.innerHTML='<div class="empty-state">Не удалось загрузить календарь. Попробуйте позже.</div>'}}
function renderCategoryFilters(){const el=$('#categoryFilters');if(!el)return;const cats=[{id:'all',title:'Все каталоги'},...allCatalogs];el.innerHTML=cats.map(c=>'<button class="category-chip '+(String(selectedCatalog)===String(c.id)?'active':'')+'" data-category="'+c.id+'">'+escapeHtml(c.title)+'</button>').join('');el.querySelectorAll('[data-category]').forEach(b=>b.addEventListener('click',()=>{selectedCatalog=b.dataset.category;renderCategoryFilters();renderCatalog()}));const genres=[...new Set(allSeries.flatMap(x=>x.genres||[]))].sort((a,b)=>a.localeCompare(b,'ru'));const years=[...new Set(allSeries.map(x=>Number(x.year)).filter(Boolean))].sort((a,b)=>b-a);const genre=$('#genreFilter'),year=$('#yearFilter');if(genre){const old=selectedGenre;genre.innerHTML='<option value="">Все жанры</option>'+genres.map(g=>'<option value="'+escapeHtml(g)+'">'+escapeHtml(g)+'</option>').join('');genre.value=old}if(year){const old=selectedYear;year.innerHTML='<option value="">Любой год</option>'+years.map(y=>'<option value="'+y+'">'+y+'</option>').join('');year.value=old}}
function renderCatalog(){
  let list=selectedCatalog==='all'?[...allSeries]:allSeries.filter(s=>String(s.catalog_id)===String(selectedCatalog));
  if(selectedGenre)list=list.filter(s=>(s.genres||[]).includes(selectedGenre));
  if(selectedYear)list=list.filter(s=>String(s.year||'')===String(selectedYear));
  const sort=$('#sortSelect')?.value,recent=new Map(readHistory().map((x,i)=>[String(x.id),i]));
  if(sort==='az')list.sort((a,b)=>a.title.localeCompare(b.title,'ru'));
  else if(sort==='newest')list.sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||'')));
  else if(sort==='recent')list.sort((a,b)=>(recent.get(String(a.id))??999)-(recent.get(String(b.id))??999));
  else list.sort((a,b)=>Number(!!b.featured)-Number(!!a.featured)||(recent.get(String(a.id))??999)-(recent.get(String(b.id))??999));
  catalogResults=list;
  const grid=$('#catalogGrid');grid.innerHTML=list.length?list.slice(0,24).map(card).join(''):'<div class="empty-state">По выбранным фильтрам ничего не найдено.</div>';
  $('#catalogCount').textContent=list.length+' материалов';
  appendCatalogMore();bindCards();
}
function appendCatalogMore(){
  const grid=$('#catalogGrid');if(!grid)return;
  grid.querySelector('#catalogLoadMore')?.remove();
  const shown=grid.querySelectorAll('.series-card').length;
  if(shown>=catalogResults.length)return;
  const button=document.createElement('button');button.id='catalogLoadMore';button.className='catalog-load-more';button.type='button';
  const remaining=catalogResults.length-shown;button.textContent='Показать ещё · '+Math.min(24,remaining)+' из '+remaining;
  button.addEventListener('click',()=>{
    const current=grid.querySelectorAll('.series-card').length;
    grid.querySelector('#catalogLoadMore')?.remove();
    grid.insertAdjacentHTML('beforeend',catalogResults.slice(current,current+24).map(card).join(''));
    appendCatalogMore();bindCards();
  });
  grid.appendChild(button);
}
function bindCards(){document.querySelectorAll('.series-card').forEach(el=>{if(el.dataset.bound)return;el.dataset.bound='1';el.addEventListener('click',e=>{if(e.target.closest('[data-fav]'))return;openSeries(el.dataset.id)})});document.querySelectorAll('[data-fav]').forEach(b=>{if(b.dataset.bound)return;b.dataset.bound='1';b.addEventListener('click',async e=>{e.stopPropagation();const id=Number(b.dataset.fav);try{let active;if(isYupikxMobileApp){if(favorites.has(id))favorites.delete(id);else favorites.add(id);saveFavorites();active=favorites.has(id)}else{const r=await api('/api/favorites/'+id,{method:'POST'});active=!!r.favorite;if(active)favorites.add(id);else favorites.delete(id)}renderRecommendations();renderProfile();document.querySelectorAll('[data-fav="'+id+'"]').forEach(btn=>{btn.classList.toggle('is-favorite',active);btn.setAttribute('aria-pressed',String(active));btn.setAttribute('aria-label',active?'Убрать из избранного':'Добавить в избранное')});toast(active?'Добавлено в избранное':'Удалено из избранного');if(currentView==='favorites')loadFavorites()}catch(err){toast(err.message)}})})}
function animate(){/* Keep card rendering lightweight on mobile WebViews. */}

function communityEsc(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function communityTime(value){const d=new Date(value);return Number.isNaN(d.getTime())?'':d.toLocaleString('ru-RU',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}
async function loadCommunity(){
 const feed=$('#communityFeed'),status=$('#communityStatus');if(!feed)return;
 feed.innerHTML='<div class="empty-state">Загружаем обсуждения…</div>';
 try{
  const d=await api(isYupikxMobileApp?'/api/guest/community':'/api/community');
  status.innerHTML=d.guest?'<b>Гостевой режим · просмотр сообщества</b><span>Публикации доступны для чтения. Для публикаций и жалоб нужен вход через Telegram.</span>':d.banned?'<b>Доступ ограничен Guard.</b><span>Причина: '+communityEsc(d.ban?.reason||'3 предупреждения')+'. Для пересмотра обратитесь к модератору.</span>':'<b>Guard на страже порядка</b><span>Ваши предупреждения: '+Number(d.warnings||0)+'/3.</span>';
  $('#communityComposer')?.classList.toggle('hidden',!!d.banned||!!d.guest);
  $('#guardModPanel').classList.toggle('hidden',!d.moderator);
  feed.innerHTML=d.posts.length?d.posts.map(p=>'<article class="community-post"><div class="community-post-top"><div class="community-avatar">'+communityEsc((p.display_name||'У').slice(0,1).toUpperCase())+'</div><div class="community-post-author"><b>'+communityEsc(p.display_name)+'</b><small>'+communityTime(p.created_at)+(p.is_mine?' · Вы':'')+'</small></div><button class="report-post" data-report="'+p.id+'" '+(p.is_mine||p.reported||d.guest?'disabled':'')+' title="Пожаловаться">⚑</button></div><p>'+communityEsc(p.body).replace(/\n/g,'<br>')+'</p></article>').join(''):'<div class="empty-state">Пока нет обсуждений. Начните разговор уважительно 🙂</div>';
  feed.querySelectorAll('[data-report]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Отправить жалобу модераторам Guard?'))return;try{await api('/api/community/posts/'+b.dataset.report+'/report',{method:'POST',body:JSON.stringify({reason:'Нарушение правил сообщества'})});b.disabled=true;toast('Жалоба отправлена модераторам')}catch(e){toast(e.message)}}));
  if(d.moderator)await loadGuardModeration();
 }catch(e){feed.innerHTML='<div class="empty-state">'+communityEsc(e.message)+'</div>'}
}
async function loadGuardModeration(){
 const root=$('#guardModContent');if(!root)return;
 try{const d=await api('/api/community/moderation');
  const reports=d.reports.map(r=>'<article class="guard-queue-item"><b>'+communityEsc(r.display_name)+' · жалоба #'+r.report_id+'</b><p>'+communityEsc(r.body)+'</p><small>'+communityEsc(r.report_reason)+'</small><div><button data-report-action="'+r.report_id+'" data-status="resolved">Подтвердить</button><button data-report-action="'+r.report_id+'" data-status="dismissed">Отклонить</button><button data-hide-post="'+r.post_id+'">Скрыть пост</button></div></article>').join('');
  const posts=d.posts.map(p=>'<article class="guard-queue-item"><b>'+communityEsc(p.display_name)+' · публикация #'+p.id+'</b><p>'+communityEsc(p.body)+'</p><button data-hide-post="'+p.id+'">Скрыть и выдать предупреждение</button></article>').join('');
  const bans=d.bans.map(b=>'<article class="guard-queue-item"><b>'+communityEsc(b.display_name)+'</b><small>Предупреждений: '+b.warnings+'</small><button data-unban="'+b.user_id+'">Снять блокировку</button></article>').join('');
  root.innerHTML='<h3>Жалобы ('+d.reports.length+')</h3>'+(reports||'<p class="muted">Открытых жалоб нет.</p>')+'<h3>Последние публикации</h3>'+(posts||'<p class="muted">Публикаций пока нет.</p>')+'<h3>Блокировки ('+d.bans.length+')</h3>'+(bans||'<p class="muted">Заблокированных нет.</p>');
  root.querySelectorAll('[data-report-action]').forEach(b=>b.addEventListener('click',async()=>{try{await api('/api/community/moderation/reports/'+b.dataset.reportAction,{method:'PATCH',body:JSON.stringify({status:b.dataset.status})});toast('Жалоба обработана');loadCommunity()}catch(e){toast(e.message)}}));
  root.querySelectorAll('[data-hide-post]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Скрыть публикацию и выдать предупреждение автору?'))return;try{await api('/api/community/moderation/posts/'+b.dataset.hidePost,{method:'PATCH',body:'{}'});toast('Публикация скрыта');loadCommunity()}catch(e){toast(e.message)}}));
  root.querySelectorAll('[data-unban]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Снять блокировку в сообществе?'))return;try{await api('/api/community/moderation/bans/'+b.dataset.unban,{method:'DELETE'});toast('Блокировка снята');loadCommunity()}catch(e){toast(e.message)}}));
 }catch(e){root.innerHTML='<p class="muted">'+communityEsc(e.message)+'</p>'}
}
$('#communitySend')?.addEventListener('click',async()=>{const input=$('#communityMessage'),button=$('#communitySend'),body=input.value.trim();if(!body)return toast('Напишите сообщение');button.disabled=true;try{const d=await api('/api/community/posts',{method:'POST',body:JSON.stringify({body})});input.value='';toast('Опубликовано');await loadCommunity()}catch(e){if(e.payload?.warning)toast(e.message);else toast(e.message);await loadCommunity()}finally{button.disabled=false}});
$('#communityRefresh')?.addEventListener('click',loadCommunity);



async function loadWheelState(){const btn=$('#wheelSpinBtn');if(!btn)return;try{const [s,h]=await Promise.all([api('/api/wheel/state'),api('/api/wheel/history')]);window.yxWheelState=s;renderWheelState(s);renderWheelHistory(h.spins||[]);loadWheelPromoAdmin()}catch(e){$('#wheelCountdown').textContent=e.message;btn.disabled=true}}
function expireWheelEvent(){if(window.yxWheelEventTimer){clearInterval(window.yxWheelEventTimer);window.yxWheelEventTimer=null}document.querySelectorAll('[data-view="wheel"]').forEach(el=>{el.style.display='none';el.classList.remove('active')});$('#wheelView')?.classList.add('hidden');if(currentView==='wheel')showView('home')}
function updateWheelEventCountdown(){const el=$('#wheelEventCountdown'),state=window.yxWheelState;if(!el||!state)return;if(!state.event_active||!state.event_ends_at){el.textContent='СОБЫТИЕ ЗАВЕРШЕНО';expireWheelEvent();return}const left=new Date(state.event_ends_at).getTime()-Date.now();if(left<=0){el.textContent='СОБЫТИЕ ЗАВЕРШЕНО';expireWheelEvent();return}const days=Math.floor(left/86400000),hours=Math.floor(left%86400000/3600000),minutes=Math.floor(left%3600000/60000),seconds=Math.floor(left%60000/1000);el.innerHTML='ДО КОНЦА СОБЫТИЯ <b>'+days+' дн. '+String(hours).padStart(2,'0')+':'+String(minutes).padStart(2,'0')+':'+String(seconds).padStart(2,'0')+'</b>'}
function renderWheelState(s){const b=$('#wheelSpinBtn'),l=$('#wheelCountdown');if(!b||!l)return;if(!s.event_active){b.disabled=true;updateWheelEventCountdown();return}document.querySelectorAll('[data-view="wheel"]').forEach(el=>el.style.display='');b.disabled=!(s.free_ready||s.bonus_spins>0||s.promo_spins>0);l.textContent=s.free_ready?'Бесплатная попытка доступна!':'Следующая бесплатная через '+formatWheelTime(s.next_free_at)+(s.bonus_spins?' · Бонусных попыток: '+s.bonus_spins:'');$('#wheelReferralStats').textContent='Приглашено друзей: '+s.total_referrals+' · Дополнительных прокруток: '+s.bonus_spins;const promoBalance=$('#wheelPromoBalance');if(promoBalance)promoBalance.textContent='Бонусных прокруток по промокодам: '+(s.promo_spins||0);$('#wheelInviteBtn').dataset.referralLink=s.referral_link;updateWheelEventCountdown();if(!window.yxWheelEventTimer)window.yxWheelEventTimer=setInterval(updateWheelEventCountdown,1000)}
function formatWheelTime(v){if(!v)return '12 часов';const n=Math.max(0,new Date(v)-Date.now()),h=Math.floor(n/3600000),m=Math.floor(n%3600000/60000);return h+' ч '+m+' мин'}
function renderWheelHistory(rows){const el=$('#wheelHistoryList');if(!el)return;const names={stars_100:'100 Telegram Stars',bear_15:'Мишка · 15 Stars',wallet:'Открытие кошелька',gift_50:'Подарок · 50 Stars',channel_post_30m:'Рекламный пост в ТГК · 30 минут',nothing_1:'Ничего',nothing_2:'Ничего',nothing_3:'Ничего'};el.innerHTML=rows.length?rows.slice(0,8).map(x=>'<div class="wheel-history-row"><b>'+escapeHtml(names[x.prize_key]||'Награда')+'</b><small>'+new Date(x.created_at).toLocaleString('ru-RU')+'</small></div>').join(''):'<div class="empty-state">Пока нет прокруток. Пусть первая будет удачной!</div>'}
async function loadWheelPromoAdmin(){const panel=$('#wheelPromoAdmin');if(!panel)return;try{const d=await api('/api/wheel/promos/admin');panel.classList.remove('hidden');const list=$('#wheelPromoAdminList');list.innerHTML=(d.promos||[]).map(p=>'<div class="yx-promo-admin-row"><div><b>'+escapeHtml(p.code)+'</b><small>'+p.spins+' прокрутка(и) · активировали '+p.redeemed+(p.max_uses?' / '+p.max_uses:'')+'</small></div><button type="button" data-promo-id="'+p.id+'" data-promo-active="'+(!p.active)+'">'+(p.active?'ОТКЛЮЧИТЬ':'ВКЛЮЧИТЬ')+'</button></div>').join('')||'<small>Промокодов пока нет.</small>';list.querySelectorAll('[data-promo-id]').forEach(btn=>btn.addEventListener('click',async()=>{btn.disabled=true;try{await api('/api/wheel/promos/admin/'+btn.dataset.promoId,{method:'PATCH',body:JSON.stringify({active:btn.dataset.promoActive==='true'})});await loadWheelPromoAdmin()}catch(e){toast(e.message);btn.disabled=false}}))}catch(e){if(e.status!==401&&e.status!==403)console.warn('Promo admin panel:',e.message)}}
$('#wheelPromoForm')?.addEventListener('submit',async e=>{e.preventDefault();const input=$('#wheelPromoInput'),button=$('#wheelPromoSubmit'),feedback=$('#wheelPromoFeedback'),code=input.value.trim().toUpperCase();if(!code){feedback.textContent='Введите промокод.';return}button.disabled=true;feedback.className='yx-promo-feedback';feedback.textContent='Проверяем промокод…';try{const d=await api('/api/wheel/promo/redeem',{method:'POST',body:JSON.stringify({code})});input.value='';feedback.className='yx-promo-feedback success';feedback.textContent='✓ '+d.message;window.yxWheelState=d.state;renderWheelState(d.state)}catch(err){feedback.className='yx-promo-feedback error';feedback.textContent=err.message}finally{button.disabled=false}});
$('#wheelPromoCreateForm')?.addEventListener('submit',async e=>{e.preventDefault();const code=$('#wheelPromoNewCode').value.trim().toUpperCase(),spins=Number($('#wheelPromoNewSpins').value||1),max=$('#wheelPromoMaxUses').value;try{const d=await api('/api/wheel/promos/admin',{method:'POST',body:JSON.stringify({code,spins,max_uses:max||null})});toast('Промокод '+d.promo.code+' создан');$('#wheelPromoNewCode').value='';$('#wheelPromoMaxUses').value='';await loadWheelPromoAdmin()}catch(err){toast(err.message)}});
$('#wheelInviteBtn')?.addEventListener('click',()=>{const link=$('#wheelInviteBtn').dataset.referralLink;if(!link)return;const text='Yupikx Library — новогодний барабан. Испытай удачу!';if(tg?.openTelegramLink)tg.openTelegramLink('https://t.me/share/url?url='+encodeURIComponent(link)+'&text='+encodeURIComponent(text));else if(navigator.share)navigator.share({title:'Yupikx Library',text,url:link}).catch(()=>{});else{navigator.clipboard?.writeText(link);toast('Реферальная ссылка скопирована')}});
function wheelTickSound(){try{const Ctx=window.AudioContext||window.webkitAudioContext;if(!Ctx)return;const ctx=window.yxWheelAudio||(window.yxWheelAudio=new Ctx());if(ctx.state==='suspended')ctx.resume();const now=ctx.currentTime,osc=ctx.createOscillator(),gain=ctx.createGain();osc.type='triangle';osc.frequency.setValueAtTime(1150,now);osc.frequency.exponentialRampToValueAtTime(420,now+.028);gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.075,now+.004);gain.gain.exponentialRampToValueAtTime(.0001,now+.035);osc.connect(gain);gain.connect(ctx.destination);osc.start(now);osc.stop(now+.04)}catch{}}
function wheelSpinSound(){let stopped=false,step=0,timer=null;const delays=[65,75,85,95,110,125,145,170,200,235,275,320,370,430,500];const tick=()=>{if(stopped)return;wheelTickSound();const delay=delays[Math.min(step++,delays.length-1)];timer=setTimeout(tick,delay)};tick();return()=>{stopped=true;if(timer)clearTimeout(timer)}}
$('#wheelSpinBtn')?.addEventListener('click',async()=>{const b=$('#wheelSpinBtn'),disc=$('#wheelDisc'),out=$('#wheelResult');if(b.disabled)return;b.disabled=true;out.classList.add('hidden');let stopSound=wheelSpinSound();try{const d=await api('/api/wheel/spin',{method:'POST',body:'{}'});const i=['stars_100','bear_15','wallet','gift_50','channel_post_30m','nothing_1','nothing_2','nothing_3'].indexOf(d.prize.key),theta=i*45,prev=window.yxWheelRotation||0,delta=360*7+((360-theta-(prev%360)+360)%360),target=prev+delta;window.yxWheelRotation=target;disc.style.transition='transform 6.2s cubic-bezier(.10,.72,.12,1)';disc.style.transform='rotate('+target+'deg)';setTimeout(()=>{stopSound();const reward=!!d.prize.reward,next=d.state?.next_free_at,remaining=next?formatWheelTime(next):'12 ч 00 мин';out.innerHTML='<div class="yx-result-kicker">YUPIKX / РЕЗУЛЬТАТ ПРОКРУТКИ</div><div class="yx-result-symbol">'+(reward?'✦':'↻')+'</div><h3>'+(reward?'Поздравляем!':'Не повезло в этот раз')+'</h3><div class="yx-result-prize">'+escapeHtml(reward?d.prize.label:'Без выигрыша')+'</div><p>'+(reward?'Твой приз уже ждёт. Чтобы получить его, напиши администратору и отправь скрин результата.':'Следующая бесплатная прокрутка через <b>'+escapeHtml(remaining)+'</b>. Или пригласи друзей — за каждого нового участника получишь дополнительную попытку.')+'</p>'+(reward?'<div class="yx-result-claim-note">'+(Number(d.state?.total_referrals||0)>=3?'Условие выполнено: приглашено '+Number(d.state.total_referrals)+' из 3 друзей.':'Чтобы забрать приз, пригласи ещё '+(3-Number(d.state?.total_referrals||0))+' человек по своей реферальной ссылке. Приглашённые должны впервые запустить бота.')+'</div><button class="yx-result-primary" id="wheelClaimPrize" data-spin-id="'+d.spin_id+'" type="button" '+(Number(d.state?.total_referrals||0)>=3?'':'disabled')+'>ЗАБРАТЬ ПРИЗ · @Rost1ksOfficial ↗</button><button class="yx-result-secondary" id="wheelResultInvite" type="button">ПРИГЛАСИТЬ ДРУЗЕЙ ↗</button>':'<button class="yx-result-primary" id="wheelResultInvite" type="button">ПРИГЛАСИТЬ ДРУЗЕЙ ↗</button>')+'<button class="yx-result-close" id="wheelResultClose" type="button">ПОНЯТНО</button>';out.classList.remove('hidden');$('#wheelResultInvite')?.addEventListener('click',()=>$('#wheelInviteBtn')?.click());$('#wheelClaimPrize')?.addEventListener('click',async ev=>{const button=ev.currentTarget,spinId=button.dataset.spinId;button.disabled=true;try{const claim=await api('/api/wheel/claim/'+encodeURIComponent(spinId),{method:'POST',body:'{}'});if(claim.eligible){if(tg?.openTelegramLink)tg.openTelegramLink(claim.admin_url);else window.open(claim.admin_url,'_blank','noopener')}else toast('Условие ещё не выполнено')}catch(err){toast(err.message)}finally{button.disabled=Number(window.yxWheelState?.total_referrals||0)<3}});$('#wheelResultClose')?.addEventListener('click',()=>out.classList.add('hidden'));out.scrollIntoView({behavior:'smooth',block:'nearest'});renderWheelState(d.state);api('/api/wheel/history').then(h=>renderWheelHistory(h.spins||[])).catch(()=>{})},6400)}catch(e){stopSound();toast(e.message);await loadWheelState()}});
function showView(view){if(view==='wheel'&&window.yxWheelState&&!window.yxWheelState.event_active)view='home';currentView=view;['home','catalog','favorites','downloads','history','profile','community','detail'].forEach(v=>$('#'+v+'View')?.classList.toggle('hidden',v!==view));document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));$('#crumb').textContent=view==='home'?'Главная':view==='detail'?'Карточка':view==='favorites'?'Избранное':view==='downloads'?'Мои загрузки':view==='history'?'История просмотров':view==='profile'?'Профиль':view==='community'?'Сообщество':view==='wheel'?'Новогодний барабан':'Каталог';$('#searchResults')?.classList.add('hidden');window.scrollTo({top:0,behavior:'auto'});if(view==='favorites')loadFavorites();if(view==='downloads')renderOfflineDownloads();if(view==='history')renderHistory();if(view==='profile')renderProfile();if(view==='catalog')loadRequests();if(view==='community')loadCommunity();if(window.gsap&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){const target=$('#'+view+'View');if(target)gsap.fromTo(target,{y:12,opacity:.65},{y:0,opacity:1,duration:.35,ease:'power2.out',clearProps:'all'})}}
async function loadFavorites(){if(isYupikxMobileApp){const rows=allSeries.filter(x=>favorites.has(Number(x.id)));$('#favoritesGrid').innerHTML=rows.length?rows.map(card).join(''):'<div class="empty-state">Здесь пока пусто. Добавляйте понравившиеся истории в избранное!</div>';bindCards();renderContinue();renderProfile();return}try{const d=await api('/api/favorites');favorites=new Set((d.series||[]).map(x=>Number(x.id)));$('#favoritesGrid').innerHTML=d.series.map(card).join('')||'<div class="empty-state">Здесь пока пусто. Добавляйте понравившиеся истории в избранное!</div>';bindCards();renderContinue();renderProfile()}catch(e){$('#favoritesGrid').innerHTML='<div class="empty-state">Не удалось загрузить избранное.</div>'}}
async function getOfflinePlugin(){return window.Capacitor?.Plugins?.OfflineDownloads||null}
async function renderOfflineDownloads(){const el=$('#yxOfflineList');if(!el||!isYupikxMobileApp)return;try{const plugin=await getOfflinePlugin();if(!plugin){el.textContent='Офлайн-загрузки недоступны в этой версии приложения.';return}const data=await plugin.list(),items=data.downloads||[];if(!items.length){el.innerHTML='<div class="empty-state">Пока ничего не скачано. Нажмите ↓ рядом с серией.</div>';return}el.innerHTML=items.map(x=>{const ep=Number(x.episodeId),series=(currentSeries?.episodes||[]).find(y=>Number(y.id)===ep),percent=x.totalBytes>0?Math.min(100,Math.round(x.downloadedBytes/x.totalBytes*100)):0;const title=x.title|| (series?series.title:'Серия #'+ep);const status=x.status==='completed'?'Готово':x.status==='failed'?'Ошибка загрузки':x.status==='paused'?'Приостановлено':x.status==='pending'?'В очереди':'Загрузка · '+percent+'%';return '<article class="offline-download-item"><div><b>'+escapeHtml(title)+'</b><small>'+status+'</small>'+(x.status!=='completed'?'<div class="offline-progress"><i style="width:'+percent+'%"></i></div>':'')+'</div><button type="button" data-offline-delete="'+ep+'">Удалить</button></article>'}).join('');el.querySelectorAll('[data-offline-delete]').forEach(btn=>btn.addEventListener('click',async()=>{try{const plugin=await getOfflinePlugin();await plugin.delete({episodeId:btn.dataset.offlineDelete});await renderOfflineDownloads();toast('Загрузка удалена')}catch(e){toast(e.message)}}))}catch(e){el.textContent='Не удалось получить список загрузок.';console.warn('Offline downloads list:',e)}}
function renderProfile(){const el=$('#profileContent');if(!el)return;const user=isYupikxMobileApp?{}:(tg?.initDataUnsafe?.user||{});const name=[user.first_name,user.last_name].filter(Boolean).join(' ')||'Гость Yupikx';const username=isYupikxMobileApp?'Без регистрации · данные на устройстве':(user.username?'@'+user.username:'Профиль Telegram');const initials=(user.first_name||'Y').slice(0,1).toUpperCase();const watched=historySeries();const genreCounts={};watched.forEach(s=>(s.genres||[]).forEach(g=>genreCounts[g]=(genreCounts[g]||0)+1));const topGenre=Object.entries(genreCounts).sort((a,b)=>b[1]-a[1])[0]?.[0]||'Пока не выбран';el.innerHTML='<div class="profile-card"><div class="profile-identity"><div class="profile-avatar">'+escapeHtml(initials)+'</div><div><div class="eyebrow muted">YUPIKX MEMBER</div><h2>'+escapeHtml(name)+'</h2><p>'+escapeHtml(username)+'</p></div></div><div class="profile-stats"><div><b>'+allSeries.length+'</b><span>В библиотеке</span></div><div><b>'+favorites.size+'</b><span>В избранном</span></div><div><b>'+watched.length+'</b><span>Открыто историй</span></div></div><div class="profile-favorite-genre"><span>ТВОЙ ЧАСТЫЙ ЖАНР</span><b>'+escapeHtml(topGenre)+'</b></div></div>'+'<div class="profile-note"><span>'+icon('sparkles')+'</span><div><b>Твоя библиотека — твоя история</b><p>'+(isYupikxMobileApp?'Избранное и история просмотров хранятся только на этом устройстве.':'Избранное синхронизируется через Telegram. История просмотров хранится на этом устройстве.')+'</p></div></div>';if(isYupikxMobileApp){/* Downloads live in their own dedicated screen. */}const mini=$('#profileAvatarMini');if(mini)mini.textContent=initials;}
async function loadReviews(seriesId){const summary=$('#reviewSummary'),list=$('#reviewList');if(!summary||!list)return;try{const d=await api(isYupikxMobileApp?'/api/guest/series/'+seriesId+'/reviews':'/api/series/'+seriesId+'/reviews');summary.innerHTML='<b>'+Number(d.average||0).toFixed(1)+'</b><span>'+icon('star')+'</span><small>'+Number(d.count||0)+' оценок</small>';list.innerHTML=(d.reviews||[]).map(r=>'<article class="review-item"><div><b>'+escapeHtml(r.display_name||'Пользователь Yupikx')+'</b><span class="review-stars">'+('★'.repeat(Number(r.rating||0)))+('☆'.repeat(5-Number(r.rating||0)))+'</span></div><p>'+escapeHtml(r.body)+'</p><small>'+new Date(r.created_at).toLocaleDateString('ru-RU')+'</small></article>').join('')||'<div class="empty-state">Пока нет опубликованных отзывов. Будьте первым!</div>'}catch{summary.textContent='Отзывы доступны в Telegram';list.innerHTML='<div class="empty-state">Откройте библиотеку через Telegram, чтобы оценивать истории.</div>'}}
async function openSeries(id){
  const s=allSeries.find(x=>String(x.id)===String(id));if(!s)return;
  try{
    let d;try{d=await api('/api/series/'+encodeURIComponent(s.slug));if(isYupikxMobileApp)try{localStorage.setItem('yupikx-offline-series-'+s.slug,JSON.stringify(d))}catch{}}catch(error){if(!isYupikxMobileApp)throw error;const cached=localStorage.getItem('yupikx-offline-series-'+s.slug);if(!cached)throw error;d=JSON.parse(cached)}
    currentSeries=d;rememberSeries(s);detailReturnView=currentView==='detail'?'catalog':currentView;showView('detail');
    const x=d.series, episodes=d.episodes||[], seasons=d.seasons||[];
    const castHtml=renderCast(x);const ruCount=(n,forms)=>{const v=Math.abs(Number(n))%100,last=v%10;return forms[v>10&&v<20?2:last===1?0:last>=2&&last<=4?1:2]};
    const officialPromo=x.slug==='avengers-doomsday'?'<div class="episode-delivery-note"><b>Официальный трейлер</b><p>Смотрите только официальный ролик Marvel Studios.</p><a class="primary-btn" href="https://youtu.be/hGaXQ8L_Z28" target="_blank" rel="noopener">Смотреть трейлер</a></div>':'';
    const backdropSource=x.banner_url||x.poster_url||(isYupikxMobileApp&&x.poster_source_url?posterProxyUrl(x):'');const hero='<div class="detail-hero"><div class="detail-backdrop">'+(backdropSource?'<img data-poster-slug="'+escapeHtml(x.slug||'')+'" src="'+escapeHtml(assetUrl(backdropSource))+'" alt="">':'')+'<div></div></div><div class="detail-heading"><div class="eyebrow muted">YUPIKX / КОЛЛЕКЦИЯ</div><h1>'+escapeHtml(x.title)+'</h1><p>'+escapeHtml(x.description||'')+'</p><div class="detail-genres">'+escapeHtml((x.genres||[]).join(' · '))+(x.year?' · '+x.year:'')+(seasons.length?' · '+seasons.length+' '+ruCount(seasons.length,['сезон','сезона','сезонов'])+' · '+episodes.length+' '+ruCount(episodes.length,['серия','серии','серий']):'')+'</div><div class="detail-actions"><button class="primary-btn detail-catalog-btn" type="button" id="detailFavorite" data-fav="'+x.id+'">'+icon('heart')+' '+(favorites.has(Number(x.id))?'В избранном':'Добавить в избранное')+'</button><button class="secondary-btn" type="button" id="detailNotifications">🔔 Уведомлять о новых сериях</button></div></div></div>';
     const hasOfficialLinks=episodes.some(ep=>ep.source_url&&!ep.telegram_file_id);const intro=episodes.length?(hasOfficialLinks?'<div class="episode-delivery-note"><b>Официальный просмотр</b><p>Официальные ссылки откроются отдельно. Видео с Telegram file_id можно смотреть прямо здесь.</p></div>':'<div class="episode-delivery-note"><b>Смотри прямо в Yupikx</b><p>Выбери серию — встроенный плеер откроет видео без перехода в чат с ботом.</p></div>')+'<section class="yx-video-player hidden" id="yxVideoPlayer"><div class="yx-video-top"><div><span class="eyebrow muted">YUPIKX PLAYER</span><h3 id="yxVideoTitle">Выберите серию</h3></div><button type="button" id="yxVideoClose" aria-label="Закрыть плеер">×</button></div><video id="yxEpisodeVideo" playsinline webkit-playsinline preload="metadata" ></video><div class="yx-seek-zones" id="yxSeekZones" aria-hidden="true"><div class="yx-seek-zone yx-seek-back"><span>−10 сек</span></div><div class="yx-seek-zone yx-seek-forward"><span>+10 сек</span></div></div><div class="yx-next-overlay" id="yxNextOverlay"><button type="button" id="yxNextEpisode" class="yx-next-episode hidden">Следующая серия <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button></div><div class="yx-controls" id="yxControls"><button type="button" id="yxPlayToggle" class="yx-control-play" aria-label="Воспроизвести">▶</button><div class="yx-control-timeline"><input id="yxSeek" type="range" min="0" max="1000" value="0" step="1" aria-label="Перемотка"><div class="yx-control-times"><span id="yxCurrentTime">00:00</span><span id="yxDuration">00:00</span></div></div><button type="button" id="yxMuteToggle" class="yx-control-icon" aria-label="Выключить звук"></button><input id="yxVolume" class="yx-volume-range" type="range" min="0" max="1" step="0.05" value="1" aria-label="Громкость"><select id="yxPlaybackRate" aria-label="Скорость воспроизведения" title="Скорость"><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select><button type="button" id="yxPipToggle" class="yx-control-icon" aria-label="Смотреть в плавающем окне" title="Picture-in-Picture">▣</button><button type="button" id="yxFullscreenToggle" class="yx-control-icon" aria-label="На весь экран"></button></div><div class="yx-player-fallback hidden" id="yxPlayerFallback" role="dialog" aria-live="polite"><div class="yx-player-fallback-card"><b>Видео долго не загружается</b><p>Можно немного подождать или открыть серию в чате с Yupikx.</p><div class="yx-player-fallback-actions"><button type="button" id="yxWaitVideo">Подождать</button><button type="button" id="yxWatchInBot">Смотреть в боте</button></div></div></div><div class="yx-video-foot"><span id="yxVideoStatus">Готов к просмотру</span><span id="yxVideoTime">00:00</span></div></section>':'';
    const seasonHtml=seasons.filter(se=>episodes.some(ep=>String(ep.season_id)===String(se.id))).sort((a,b)=>Number(a.season_number)-Number(b.season_number)).map(se=>{
      const items=episodes.filter(ep=>String(ep.season_id)===String(se.id));
      return '<details class="season-block season-accordion"><summary><span>'+escapeHtml(se.title||('Сезон '+se.season_number))+'</span><span class="season-count">'+items.length+' сер.</span><span class="season-chevron">⌄</span></summary><div class="season-episodes">'+
        (items.length?items.map(ep=>'<div class="episode-row"><span class="episode-number">'+String(ep.episode_number).padStart(2,'0')+'</span><div class="episode-info"><b>'+escapeHtml(ep.title)+'</b><div class="muted">Серия '+ep.episode_number+'</div></div><div class="episode-actions"><button data-request-episode="'+ep.id+'" data-external="'+(ep.source_url&&!ep.telegram_file_id?'true':'false')+'" data-external-url="'+escapeHtml(ep.source_url||'')+'" data-release-at="'+(ep.release_at||'')+'">'+icon('send')+' <span class="episode-button-label">'+(ep.source_url&&!ep.telegram_file_id?'Смотреть на Disney+':'Смотреть в плеере')+'</span></button>'+(isYupikxMobileApp&&ep.downloadable?'<button class="episode-download-btn" type="button" data-download-episode="'+ep.id+'" aria-label="Скачать серию" title="Скачать для офлайн-просмотра">↓</button>':'')+'</div></div>').join(''):'<div class="empty-state">В этом сезоне пока нет опубликованных серий.</div>')+'</div></details>';
    }).join('');
    const communityHtml='<section class="community-panel"><div class="section-head"><div><div class="eyebrow muted">YUPIKX COMMUNITY</div><h2>Оценки и <em>отзывы</em></h2></div><div id="reviewSummary" class="review-summary">Загрузка…</div></div><form id="reviewForm" class="review-form"><label>Твоя оценка<select id="reviewRating" required><option value="5">★★★★★ · 5</option><option value="4">★★★★☆ · 4</option><option value="3">★★★☆☆ · 3</option><option value="2">★★☆☆☆ · 2</option><option value="1">★☆☆☆☆ · 1</option></select></label><label>Короткий отзыв<textarea id="reviewBody" maxlength="600" rows="3" placeholder="Поделитесь впечатлением (необязательно)"></textarea></label><button class="primary-btn" type="submit">Отправить оценку</button><small class="muted">Текстовые отзывы сначала проверяются администрацией. Оценка сохраняется сразу.</small></form><div id="reviewList" class="review-list"><div class="empty-state">Загружаем отзывы…</div></div></section>';$('#detailContent').innerHTML=hero+castHtml+officialPromo+intro+communityHtml+(seasonHtml|| (x.slug==='avengers-doomsday'?'<div class="empty-state">Полный фильм пока не размещён. Здесь доступен официальный трейлер и информация о премьере.</div>':'<div class="empty-state">Серии пока не добавлены.</div>'));
    bindCards();
    if(isYupikxMobileApp){$('#reviewForm')?.classList.add('hidden');$('#reviewForm')?.insertAdjacentHTML('afterend','<p class="guest-feature-note">Гостевой режим: отзывы доступны для чтения. Чтобы оставить оценку, войдите через Telegram.</p>')}loadReviews(x.id);
    $('#reviewForm')?.addEventListener('submit',async ev=>{ev.preventDefault();const btn=ev.currentTarget.querySelector('button[type="submit"]');btn.disabled=true;try{const body=$('#reviewBody').value.trim();await api('/api/series/'+x.id+'/reviews',{method:'POST',body:JSON.stringify({rating:Number($('#reviewRating').value),body})});$('#reviewBody').value='';toast(body?'Оценка сохранена. Отзыв отправлен на проверку.':'Оценка сохранена');await loadReviews(x.id)}catch(err){toast(err.message)}finally{btn.disabled=false}});
    const notificationButton=$('#detailNotifications');
    if(notificationButton){if(isYupikxMobileApp){const subs=readMobileSubscriptions(),key=String(x.id);notificationButton.textContent=subs[key]?'🔔 Уведомления включены':'🔔 Уведомлять о новых сериях';notificationButton.addEventListener('click',async()=>{notificationButton.disabled=true;try{const current=readMobileSubscriptions();if(current[key]){delete current[key];writeMobileSubscriptions(current);notificationButton.textContent='🔕 Уведомления выключены';toast('Уведомления отключены')}else{const allowed=await requestLocalNotificationPermission();if(!allowed)throw new Error('Разрешите уведомления Yupikx в настройках Android.');const latest=(d.episodes||[]).filter(ep=>ep.published!==false).reduce((m,ep)=>Math.max(m,Number(ep.id)||0),0);current[key]={slug:x.slug,title:x.title,lastEpisodeId:latest};writeMobileSubscriptions(current);notificationButton.textContent='🔔 Уведомления включены';toast('Будем проверять новые серии, пока приложение активно.')} }catch(e){toast(e.message)}finally{notificationButton.disabled=false}})}else{try{const state=await api('/api/series/'+x.id+'/notifications');notificationButton.textContent=state.subscribed?'🔔 Уведомления включены':'🔔 Уведомлять о новых сериях';}catch{notificationButton.textContent='🔔 Войти через Telegram для уведомлений';}notificationButton.addEventListener('click',async()=>{notificationButton.disabled=true;try{const state=await api('/api/series/'+x.id+'/notifications',{method:'POST'});notificationButton.textContent=state.subscribed?'🔔 Уведомления включены':'🔕 Уведомления выключены';toast(state.subscribed?'Подписка на новые серии включена':'Уведомления отключены');}catch(e){toast(e.message)}finally{notificationButton.disabled=false}})}}
    if(episodeCountdownInterval)clearInterval(episodeCountdownInterval);
    const updateEpisodeTimers=()=>document.querySelectorAll('[data-request-episode]').forEach(btn=>{
      const label=btn.querySelector('.episode-button-label');if(!label||btn.dataset.locked==='sent')return;
      const left=(btn.dataset.releaseAt?new Date(btn.dataset.releaseAt).getTime():0)-Date.now();
      if(left>0){btn.disabled=true;const t=Math.ceil(left/1000),d=Math.floor(t/86400),h=Math.floor(t%86400/3600),m=Math.floor(t%3600/60),s=t%60;label.textContent='Через '+(d?d+'д ':'')+(h?h+'ч ':'')+(m?m+'м ':'')+s+'с';}
      else{btn.disabled=false;label.textContent=btn.dataset.external==='true'?'Смотреть на Disney+':'Получить видео';}
    });
    updateEpisodeTimers();episodeCountdownInterval=setInterval(updateEpisodeTimers,1000);
    const player=$('#yxVideoPlayer'),video=$('#yxEpisodeVideo'),videoTitle=$('#yxVideoTitle'),videoStatus=$('#yxVideoStatus'),videoTime=$('#yxVideoTime');$('#yxWatchInBot')?.classList.toggle('hidden',isYupikxMobileApp);
    let activePlaybackEpisode=0,lastProgressSave=0,videoWaitTimer=0;const nextEpisodeButton=$('#yxNextEpisode');const orderedSeasonEpisodes=(seasons||[]).slice().sort((a,b)=>Number(a.season_number)-Number(b.season_number)).flatMap(se=>(episodes||[]).filter(ep=>String(ep.season_id)===String(se.id)).sort((a,b)=>Number(a.episode_number)-Number(b.episode_number)));const updateNextEpisode=()=>{if(!nextEpisodeButton)return;const at=orderedSeasonEpisodes.findIndex(ep=>Number(ep.id)===Number(activePlaybackEpisode));const hasNext=at>=0&&at<orderedSeasonEpisodes.length-1;nextEpisodeButton.classList.toggle('hidden',!hasNext);nextEpisodeButton.dataset.nextEpisodeId=hasNext?String(orderedSeasonEpisodes[at+1].id):''};const fallback=$('#yxPlayerFallback');const showPlaybackFallback=()=>{if(fallback)fallback.classList.remove('hidden')};const hidePlaybackFallback=()=>{if(fallback)fallback.classList.add('hidden')};const armPlaybackWait=()=>{clearTimeout(videoWaitTimer);videoWaitTimer=setTimeout(()=>{if(video&&!video.paused&&video.readyState<3)showPlaybackFallback();else if(video&&video.readyState<2&&activePlaybackEpisode)showPlaybackFallback()},20000)};
    const fmtTime=n=>{n=Math.max(0,Math.floor(Number(n)||0));return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')};
    const savePlaybackProgress=async(force=false)=>{
      if(!activePlaybackEpisode||!video||!Number.isFinite(video.duration)||video.duration<=0)return;
      const now=Date.now();if(!force&&now-lastProgressSave<10000)return;lastProgressSave=now;
      if(isYupikxMobileApp){saveGuestProgress(activePlaybackEpisode,{position_seconds:Math.floor(video.currentTime),duration_seconds:Math.floor(video.duration),completed:video.currentTime>=video.duration-15});return}try{await api('/api/progress/'+activePlaybackEpisode,{method:'POST',body:JSON.stringify({position_seconds:Math.floor(video.currentTime),duration_seconds:Math.floor(video.duration)})})}catch(e){console.warn('Yupikx playback progress was not saved:',e.message)}
    };
    // Custom Yupikx controls: no reliance on Telegram's native video toolbar.
    const playButton=$('#yxPlayToggle'),seek=$('#yxSeek'),currentTimeLabel=$('#yxCurrentTime'),durationLabel=$('#yxDuration'),muteButton=$('#yxMuteToggle'),volume=$('#yxVolume'),fullscreenButton=$('#yxFullscreenToggle'),pipButton=$('#yxPipToggle'),rateSelect=$('#yxPlaybackRate');
    const syncPlayButton=()=>{if(playButton){playButton.innerHTML=icon(video?.paused?'playControl':'pauseControl');playButton.setAttribute('aria-label',video?.paused?'Воспроизвести':'Пауза')}};
    let playerControlsTimer=0;const showPlayerControls=()=>{if(!player||!isYxFullscreen())return;player.classList.remove('yx-controls-hidden');clearTimeout(playerControlsTimer);if(video&&!video.paused&&!video.ended)playerControlsTimer=setTimeout(()=>player.classList.add('yx-controls-hidden'),2600)};const initPlayerIcons=()=>{if(muteButton)muteButton.innerHTML=icon(video?.muted?'muteControl':'volumeControl');if(fullscreenButton)fullscreenButton.innerHTML=icon('expandControl')};
    const isYxFullscreen=()=>!!(document.fullscreenElement===player||document.webkitFullscreenElement===player||player?.classList.contains('yx-fullscreen'));
    const syncFullscreen=()=>{const native=document.fullscreenElement===player||document.webkitFullscreenElement===player;const active=!!native||!!player?.classList.contains('yx-fullscreen');player?.classList.toggle('yx-fullscreen',active);document.body.classList.toggle('yx-video-fullscreen',active);if(fullscreenButton)fullscreenButton.innerHTML=icon(active?'compressControl':'expandControl');};
    let yxPlayerHome=null;
    const enterYxFullscreen=async()=>{if(!player)return;tg=window.Telegram?.WebApp||tg;if(!yxPlayerHome){const marker=document.createComment('yx-player-home');player.parentNode?.insertBefore(marker,player);yxPlayerHome={marker,parent:marker.parentNode}}if(player.parentNode!==document.body)document.body.appendChild(player);player.classList.remove('hidden');player.classList.add('yx-fullscreen');document.body.classList.add('yx-video-fullscreen');syncFullscreen();try{if(typeof tg?.requestFullscreen==='function')await tg.requestFullscreen();else if(typeof player.requestFullscreen==='function')await player.requestFullscreen();else tg?.expand?.();try{if(screen.orientation?.lock)await screen.orientation.lock('landscape')}catch(e){console.info('Android/Telegram did not allow landscape lock; fullscreen remains available',e)}}catch(e){console.info('Fullscreen API unavailable; keeping immersive layout',e)}syncFullscreen();showPlayerControls()};
    const exitYxFullscreen=async()=>{tg=window.Telegram?.WebApp||tg;try{if(typeof tg?.unlockOrientation==='function')tg.unlockOrientation();else screen.orientation?.unlock?.();if(tg?.isFullscreen&&tg?.exitFullscreen)tg.exitFullscreen();if(document.fullscreenElement&&document.exitFullscreen)await document.exitFullscreen();else if(document.webkitFullscreenElement&&document.webkitExitFullscreen)document.webkitExitFullscreen()}catch(e){console.warn('Fullscreen exit request failed',e)}player?.classList.remove('yx-fullscreen');document.body.classList.remove('yx-video-fullscreen');if(yxPlayerHome?.marker?.parentNode){yxPlayerHome.marker.parentNode.insertBefore(player,yxPlayerHome.marker);yxPlayerHome.marker.remove()}yxPlayerHome=null;syncFullscreen()};
    playButton?.addEventListener('click',()=>{if(video?.paused)video.play().catch(()=>{});else video?.pause()});
    seek?.addEventListener('input',()=>{if(video&&Number.isFinite(video.duration)&&video.duration>0){video.currentTime=(Number(seek.value)/1000)*video.duration}});
    muteButton?.addEventListener('click',()=>{if(!video)return;video.muted=!video.muted;muteButton.innerHTML=icon(video.muted?'muteControl':'volumeControl');muteButton.setAttribute('aria-label',video.muted?'Включить звук':'Выключить звук')});
    volume?.addEventListener('input',()=>{if(!video)return;video.volume=Number(volume.value);video.muted=video.volume===0;if(muteButton){muteButton.innerHTML=icon(video.muted?'muteControl':'volumeControl');muteButton.setAttribute('aria-label',video.muted?'Включить звук':'Выключить звук')}showPlayerControls()});
    fullscreenButton?.addEventListener('click',()=>{if(isYxFullscreen())exitYxFullscreen();else enterYxFullscreen()});
     rateSelect?.addEventListener('change',()=>{if(video)video.playbackRate=Math.max(.5,Math.min(2,Number(rateSelect.value)||1))});
     pipButton?.addEventListener('click',async()=>{try{if(!video||video.paused)throw new Error('Сначала запустите видео.');const nativePip=window.Capacitor?.Plugins?.YupikxPip;if(isYupikxMobileApp&&nativePip){await nativePip.enter({aspectRatio:16/9});return}if(document.pictureInPictureEnabled&&video.requestPictureInPicture){await video.requestPictureInPicture();return}throw new Error('Picture-in-Picture недоступен на этом устройстве.')}catch(e){toast(e.message||'Не удалось открыть плавающее окно.')}});
    video?.addEventListener('play',syncPlayButton);video?.addEventListener('pause',syncPlayButton);video?.addEventListener('ended',syncPlayButton);
    initPlayerIcons();player?.addEventListener('pointermove',showPlayerControls,{passive:true});player?.addEventListener('pointerdown',showPlayerControls,{passive:true});player?.addEventListener('touchstart',showPlayerControls,{passive:true});video?.addEventListener('play',showPlayerControls);video?.addEventListener('pause',()=>{clearTimeout(playerControlsTimer);player?.classList.remove('yx-controls-hidden')});
    document.addEventListener('fullscreenchange',syncFullscreen);document.addEventListener('webkitfullscreenchange',syncFullscreen);tg?.onEvent?.('fullscreenChanged',syncFullscreen);tg?.onEvent?.('fullscreenFailed',event=>{console.warn('Telegram fullscreen unavailable:',event?.error||'unknown');syncFullscreen()});
    const seekZones=$('#yxSeekZones');let lastSeekTap=0,lastSeekSide='';const seekByTen=(side)=>{if(!video||!Number.isFinite(video.duration)||video.duration<=0)return;video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+(side==='forward'?10:-10)));const zone=seekZones?.querySelector(side==='forward'?'.yx-seek-forward':'.yx-seek-back');if(zone){zone.classList.remove('is-active');void zone.offsetWidth;zone.classList.add('is-active');setTimeout(()=>zone.classList.remove('is-active'),650)}showPlayerControls()};seekZones?.addEventListener('touchend',e=>{const t=e.changedTouches?.[0];if(!t)return;const side=t.clientX>window.innerWidth/2?'forward':'back',now=Date.now();if(now-lastSeekTap<330&&side===lastSeekSide){e.preventDefault();seekByTen(side);lastSeekTap=0;lastSeekSide=''}else{lastSeekTap=now;lastSeekSide=side}},{passive:false});seekZones?.addEventListener('dblclick',e=>{e.preventDefault();const r=seekZones.getBoundingClientRect();seekByTen(e.clientX>r.left+r.width/2?'forward':'back')});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isYxFullscreen())exitYxFullscreen();if((e.key==='f'||e.key==='F')&&player&&!player.classList.contains('hidden'))enterYxFullscreen()});
    video?.addEventListener('timeupdate',()=>{const now=fmtTime(video.currentTime),duration=fmtTime(video.duration);if(videoTime)videoTime.textContent=now+' / '+duration;if(currentTimeLabel)currentTimeLabel.textContent=now;if(durationLabel)durationLabel.textContent=duration;if(seek&&Number.isFinite(video.duration)&&video.duration>0)seek.value=String(Math.round(video.currentTime/video.duration*1000));savePlaybackProgress(false)});video?.addEventListener('loadedmetadata',()=>{if(durationLabel)durationLabel.textContent=fmtTime(video.duration);if(seek)seek.value='0';syncPlayButton()});
    video?.addEventListener('ended',()=>{savePlaybackProgress(true);if(nextEpisodeButton&&!nextEpisodeButton.classList.contains('hidden'))nextEpisodeButton.classList.add('is-ready')});
    nextEpisodeButton?.addEventListener('click',()=>{const id=nextEpisodeButton.dataset.nextEpisodeId;if(!id)return;const target=[...document.querySelectorAll('[data-request-episode]')].find(el=>String(el.dataset.requestEpisode)===String(id));if(target){nextEpisodeButton.classList.remove('is-ready');target.click()}});
    video?.addEventListener('waiting',()=>{if(videoStatus)videoStatus.textContent='Загрузка видео…';armPlaybackWait()});
    video?.addEventListener('playing',()=>{clearTimeout(videoWaitTimer);hidePlaybackFallback();if(videoStatus)videoStatus.textContent='Воспроизведение'});
    video?.addEventListener('error',()=>{clearTimeout(videoWaitTimer);if(videoStatus)videoStatus.textContent='Источник не отвечает';showPlaybackFallback()});
    $('#yxWaitVideo')?.addEventListener('click',()=>{hidePlaybackFallback();if(video){video.load();video.play().catch(()=>{});armPlaybackWait()}});
    $('#yxWatchInBot')?.addEventListener('click',async()=>{const btn=$('#yxWatchInBot');if(!activePlaybackEpisode)return;btn.disabled=true;btn.textContent='Отправляем…';try{await savePlaybackProgress(true);const result=await api('/api/episodes/'+encodeURIComponent(activePlaybackEpisode)+'/request',{method:'POST'});toast(result.already_sent?'Серия уже отправлена в чат с Yupikx':'Серия отправлена в чат с Yupikx');if(tg?.openTelegramLink)tg.openTelegramLink('https://t.me/YupikxLibary_bot');else if(tg?.openLink)tg.openLink('https://t.me/YupikxLibary_bot');else window.open('https://t.me/YupikxLibary_bot','_blank','noopener')}catch(e){toast(e.message)}finally{btn.disabled=false;btn.textContent='Смотреть в боте'}});
    $('#yxVideoClose')?.addEventListener('click',()=>{clearTimeout(videoWaitTimer);hidePlaybackFallback();savePlaybackProgress(true);video?.pause();if(player)player.classList.add('hidden')});
    document.querySelectorAll('[data-download-episode]').forEach(btn=>btn.addEventListener('click',async()=>{const episodeId=Number(btn.dataset.downloadEpisode);btn.disabled=true;try{const plugin=await getOfflinePlugin();if(!plugin)throw new Error('Обновите Yupikx до версии с офлайн-загрузками.');const prepared=await api('/api/episodes/'+encodeURIComponent(episodeId)+'/playback',{method:'POST'});const url=new URL(prepared.stream_url,API_BASE).href;await plugin.enqueue({url,title:(currentSeries?.series?.title||'Yupikx')+' · серия',episodeId:String(episodeId)});btn.textContent='…';toast('Загрузка добавлена. Она продолжится в фоне.')}catch(e){toast(e.message)}finally{btn.disabled=false}}));
    document.querySelectorAll('[data-request-episode]').forEach(b=>b.addEventListener('click',async()=>{
      if(b.disabled)return;
      const episodeId=Number(b.dataset.requestEpisode),external=b.dataset.external==='true';
      if(external){if(isYupikxMobileApp){const externalUrl=b.dataset.externalUrl;if(externalUrl)window.open(externalUrl,'_blank','noopener');else toast('Внешняя ссылка недоступна.');return}try{const result=await api('/api/episodes/'+encodeURIComponent(episodeId)+'/request',{method:'POST'});if(result.url){if(tg?.openLink)tg.openLink(result.url);else window.open(result.url,'_blank','noopener')}}catch(e){toast(e.message)}return}
      b.disabled=true;const label=b.querySelector('.episode-button-label'),original=label?.textContent||'Смотреть в плеере';if(label)label.textContent='Подготавливаем…';
      try{
        let localOfflineUri='';let result=null;if(isYupikxMobileApp){try{const plugin=await getOfflinePlugin(),downloads=await plugin?.list(),local=(downloads?.downloads||[]).find(x=>String(x.episodeId)===String(episodeId)&&x.status==='completed'&&x.uri);if(local){localOfflineUri=window.Capacitor?.convertFileSrc?window.Capacitor.convertFileSrc(local.uri):local.uri;result={ok:true,stream_url:'',progress:readGuestProgress()[String(episodeId)]||{position_seconds:0,duration_seconds:0,completed:false}}}}catch(e){console.warn('Offline local file lookup:',e)}}if(!result)result=await api('/api/episodes/'+encodeURIComponent(episodeId)+'/playback',{method:'POST'});if(isYupikxMobileApp){const local=readGuestProgress()[String(episodeId)];if(local)result.progress=local}
        if(!player||!video)throw new Error('Плеер не найден. Обновите Mini App.');
        if(activePlaybackEpisode&&activePlaybackEpisode!==episodeId)await savePlaybackProgress(true);
        video.pause();activePlaybackEpisode=episodeId;updateNextEpisode();nextEpisodeButton?.classList.remove('is-ready');videoTitle.textContent=(currentSeries?.series?.title||'Yupikx')+' · '+(b.closest('.episode-row')?.querySelector('.episode-info b')?.textContent||'Серия');
        videoStatus.textContent='Подключаем видео…';videoTime.textContent='00:00';hidePlaybackFallback();player.classList.remove('hidden');
        const restore=()=>{const p=Number(result.progress?.position_seconds)||0;if(p>5&&p<Math.max(0,video.duration-15)){video.currentTime=p;videoStatus.textContent='Продолжаем с '+fmtTime(p)}else videoStatus.textContent='Готов к просмотру';video.removeEventListener('loadedmetadata',restore)};
        video.addEventListener('loadedmetadata',restore);const playbackSource=localOfflineUri||result.stream_url;video.src=playbackSource;video.load();armPlaybackWait();
        player.scrollIntoView({behavior:'smooth',block:'center'});
        try{await video.play()}catch{videoStatus.textContent='Нажмите Play для начала просмотра'}
        document.querySelectorAll('[data-request-episode]').forEach(x=>{const t=x.querySelector('.episode-button-label');if(t&&x!==b&&x.dataset.external!=='true')t.textContent='Смотреть в плеере'});
        if(label)label.textContent='Открыто в плеере';toast('Видео открыто в Yupikx');
      }catch(e){toast(e.message);if(label)label.textContent=original}
      finally{b.disabled=false;renderContinue()}
    }));
  }catch(e){
    if(e.status===403&&e.payload?.open_bot){tg?.close();return}
    const channel=e.message.match(/@([a-zA-Z0-9_]{5,32})/);
    if(channel&&channel[1].toLowerCase()==='shriftogrammer'){
      showView('detail');
      $('#detailContent').innerHTML='<div class="detail-heading"><div class="eyebrow muted">YUPIKX / ДОСТУП</div><h1>🔒 Нужна подписка</h1><p>Чтобы открыть карточку «Мстители: Судный день», подпишитесь на канал @ShriftoGrammer.</p><a class="primary-btn" href="https://t.me/ShriftoGrammer" target="_blank" rel="noopener">Подписаться на канал</a><button class="secondary-btn" id="checkDoomsdaySub" type="button">Я подписался — проверить</button></div>';
      $('#checkDoomsdaySub').addEventListener('click',()=>openSeries(id));
    }else toast(e.message);
    console.error('Yupikx series load failed:',e)
  }
}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.view)));
$('#profileOpen')?.addEventListener('click',()=>showView('profile'));
$('#spotlightOpen')?.addEventListener('click',()=>{const id=$('#spotlightOpen').dataset.seriesId;if(id)openSeries(id)});
document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.goto)));
$('#exploreBtn').addEventListener('click',()=>showView('catalog'));
let randomPickRunning=false;
function runRandomPick(){
  if(randomPickRunning)return;
  if(!allSeries.length){toast('Каталог ещё загружается');return}
  const pool=allSeries.filter(s=>s&&s.id);
  if(!pool.length){toast('В каталоге пока нет историй');return}
  const extremePool=pool.filter(isExtremeHorror);
  const winner=(extremePool.length&&Math.random()<0.03)?extremePool[Math.floor(Math.random()*extremePool.length)]:pool[Math.floor(Math.random()*pool.length)];
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const button=$('#randomPickBtn');
  randomPickRunning=true;
  if(button){button.disabled=true;button.setAttribute('aria-busy','true')}
  const overlay=document.createElement('div');
  overlay.className='yx-random-overlay';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label','Случайный выбор Yupikx');
  // Показываем весь каталог: каждая карточка участвует в прокрутке ровно один раз.
  const reel=[...pool];
  for(let i=reel.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [reel[i],reel[j]]=[reel[j],reel[i]];
  }
  const winnerIndex=reel.findIndex(item=>String(item.id)===String(winner.id));
  const cards=reel.map((s,i)=>'<div class="yx-random-card'+(i===winnerIndex?' is-winner':'')+'" data-reel-index="'+i+'">'+(s.poster_url?'<img data-poster-slug="'+escapeHtml(s.slug||'')+'" src="'+escapeHtml(assetUrl(s.poster_url))+'" alt="" loading="eager" decoding="async">':'<div class="yx-random-placeholder">Y.</div>')+'<span>'+escapeHtml(s.title||'История')+'</span></div>').join('');
  overlay.innerHTML='<div class="yx-random-backdrop"></div><div class="yx-random-content"><div class="yx-random-kicker"><i></i> YUPIKX RANDOM PICK</div><h2>Выбираем твою историю</h2><p class="yx-random-subtitle">Сейчас решит случай.</p><div class="yx-random-stage"><div class="yx-random-marker"></div><div class="yx-random-track">'+cards+'</div></div><div class="yx-random-status">ПЕРЕМЕШИВАЕМ КОЛЛЕКЦИЮ <span>✦</span></div><button type="button" class="yx-random-skip">Пропустить анимацию</button></div>';
  document.body.appendChild(overlay);
  const track=overlay.querySelector('.yx-random-track');
  const cardWidth=window.matchMedia('(max-width:600px)').matches?116:148;
  const gap=14;
  track.style.setProperty('--reel-card-width',cardWidth+'px');
  track.style.setProperty('--reel-gap',gap+'px');
  const initial=-(cardWidth/2);
  const target=-(winnerIndex*(cardWidth+gap)+cardWidth/2);
  track.style.transform='translate3d('+initial+'px,0,0)';
  const reveal=()=>{
    if(!overlay.isConnected)return;
    overlay.classList.add('is-revealed');
    overlay.querySelector('.yx-random-status').innerHTML='YUPIKX НАШЁЛ ТВОЮ ИСТОРИЮ <span>✦</span>';
    overlay.querySelector('.yx-random-subtitle').textContent='Знакомимся с выпавшей историей…';
    const win=overlay.querySelector('.is-winner');
    if(win)win.classList.add('winner-glow');
    const scene=document.createElement('div');
    scene.className='yx-card-reveal';
    const info=[winner.year||'',(winner.genres||[]).slice(0,3).join(' · '),statusLabel(winner.status)].filter(Boolean);
    const description=String(winner.description||winner.synopsis||'Описание пока не добавлено в каталог.');
    scene.innerHTML=
      '<div class="yx-card-reveal-halo"></div>'+
      '<div class="yx-card-reveal-label">YOUR NEXT STORY</div>'+
      '<div class="yx-picked-card yx-picked-card-static">'+
        '<div class="yx-picked-card-back yx-picked-card-static-face">'+
          (winner.poster_url?'<img class="yx-picked-card-thumb" data-poster-slug="'+escapeHtml(winner.slug||'')+'" src="'+escapeHtml(assetUrl(winner.poster_url))+'" alt="">':'<div class="yx-picked-card-thumb yx-picked-placeholder">Y.</div>')+
          '<span>ВЫПАЛО В YUPIKX</span>'+
          '<b>'+escapeHtml(winner.title||'Твоя история')+'</b>'+
          '<small class="yx-card-info-meta">'+escapeHtml(info.join('  /  ')||'YUPIKX SELECTION')+'</small>'+
          '<p>'+escapeHtml(description)+'</p>'+
          '<i>YUPIKX SELECTION</i>'+
        '</div>'+
      '</div>'+
      '<div class="yx-picked-caption">'+
        '<span class="yx-talk-line yx-talk-one">М-м...</span>'+
        '<b class="yx-talk-line yx-talk-two">'+escapeHtml(winner.title||'Твоя история')+'</b>'+
        '<span class="yx-talk-line yx-talk-three">Интересный фильм?</span>'+
        '<small class="yx-talk-line yx-talk-four">Удачи, посмотри обязательно!</small>'+
      '</div>';
    overlay.querySelector('.yx-random-content').appendChild(scene);
    overlay.classList.add('has-card-reveal');
    overlay.querySelector('.yx-random-status').innerHTML='YUPIKX ВЫБРАЛ <span>✦</span>';
    const pickedCard=scene.querySelector('.yx-picked-card');
    if(pickedCard)pickedCard.classList.add('is-visible');
    const lines=[...overlay.querySelectorAll('.yx-talk-line')];
    [350,1250,2450,3650].forEach((delay,index)=>setTimeout(()=>{
      if(overlay.isConnected)lines[index]?.classList.add('is-speaking');
    },delay));
    setTimeout(()=>{
      if(!overlay.isConnected)return;
      overlay.classList.add('is-leaving');
      setTimeout(()=>{overlay.remove();randomPickRunning=false;if(button){button.disabled=false;button.removeAttribute('aria-busy')}openSeries(winner.id)},reduced?0:420);
    },reduced?250:5900);
  };
  const finish=()=>{track.style.transition='none';track.style.transform='translate3d('+target+'px,0,0)';reveal()};
  overlay.querySelector('.yx-random-skip').addEventListener('click',finish,{once:true});
  if(reduced){finish();return}
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    track.style.transition='transform 4.7s cubic-bezier(.08,.72,.12,1)';
    track.style.transform='translate3d('+target+'px,0,0)';
    setTimeout(reveal,Math.min(9000,Math.max(4800,reel.length*115)));
  }));
}
$('#randomPickBtn')?.addEventListener('click',runRandomPick);
$('#backBtn').addEventListener('click',()=>showView(detailReturnView||'catalog'));
function syncThemeIcon(){const name=document.documentElement.dataset.theme==='dark'?'sun':'moon';document.querySelectorAll('#themeToggle [data-icon],#themeToggleMobile [data-icon]').forEach(el=>el.innerHTML=icon(name))}
function toggleTheme(){const html=document.documentElement;html.dataset.theme=html.dataset.theme==='dark'?'light':'dark';localStorage.setItem('yupikx-theme-v2',html.dataset.theme);syncThemeIcon()}
$('#themeToggle').addEventListener('click',toggleTheme);$('#themeToggleMobile').addEventListener('click',toggleTheme);
const saved=localStorage.getItem('yupikx-theme-v2');if(saved)document.documentElement.dataset.theme=saved;syncThemeIcon();
function normalizeSearchText(value){return String(value||'').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ')}
function detectSearchIntent(query){
  const aliases=[
    {type:'horror',words:['хоррор','хорор','ужас','ужасы','ужастик','ужастики','horror']},
    {type:'series',words:['сериал','сериалы','series','tv show','tv shows']},
    {type:'film',words:['фильм','фильмы','кино','movie','movies','film','films']},
    {type:'cartoon',words:['мультфильм','мультфильмы','мультик','мультики','анимация','cartoon','cartoons']},
    {type:'anime',words:['аниме','anime']}
  ];
  for(const item of aliases)for(const word of item.words){if(query===word)return {type:item.type,term:''};if(query.startsWith(word+' '))return {type:item.type,term:query.slice(word.length).trim()}}
  return {type:'title',term:query};
}
function searchSeriesType(series){
  const genres=normalizeSearchText((series.genres||[]).join(' '));
  const seasons=(series.seasons||[]).map(x=>normalizeSearchText(x.title||''));
  const combined=genres+' '+normalizeSearchText(series.title||'')+' '+seasons.join(' ');
  const anime=/anime|аниме/.test(combined)||/^(your-name-2016|a-silent-voice-2016|cyberpunk-edgerunners|jujutsu-kaisen|death-note-2006|solo-leveling|horimiya|tsukimichi-moonlit-fantasy|tonikaku-kawaii|tonikaku-kawaii-high-school-days|tower-of-god|shikimoris-not-just-a-cutie|owari-no-seraph|frieren-beyond-journeys-end|classroom-of-the-elite|berserk|attack-on-titan|darling-in-the-franxx|bleach|my-hero-academia|black-clover|the-promised-neverland|akame-ga-kill|to-your-eternity|tokyo-revengers|kusuriya-no-hitorigoto|demon-slayer-kimetsu-no-yaiba|howls-moving-castle|маг-целитель-новый-старт)$/.test(String(series.slug||''));
  const cartoon=!anime&&(/мультфильм|мультик|анимац|cartoon|animation/.test(combined));
  const horror=/ужас|хоррор|horror/.test(genres);
  const isFilm=seasons.some(x=>/фильм|полная версия|полный фильм|все фильмы|movie/.test(x));
  const hasSeriesSeason=seasons.some(x=>/сезон|season|серия|серии|series|оригинальный сериал|ona/.test(x));
  const isSeries=!anime&&!cartoon&&!isFilm&&(hasSeriesSeason||/сериал|tv show/.test(genres));
  return {anime,cartoon,horror,series:isSeries,film:isFilm};
}
function buildSearchIndex(){
  searchIndex=allSeries.map(series=>({
    series,
    title:normalizeSearchText(series.title),
    text:normalizeSearchText([series.title,(series.genres||[]).join(' '),series.year||''].join(' ')),
    type:searchSeriesType(series),
    updated:Number(new Date(series.updated_at||0))||0
  }));
}
function renderSearchResults(query){
  const box=$('#searchResults');if(!box)return;
  const q=normalizeSearchText(query);
  if(!q){box.classList.add('hidden');box.innerHTML='';return}
  const intent=detectSearchIntent(q),term=intent.term||(intent.type==='title'?q:'');
  let results=searchIndex.filter(item=>{
    if(intent.type==='horror'&&!item.type.horror)return false;
    if(intent.type==='series'&&!item.type.series)return false;
    if(intent.type==='film'&&!item.type.film)return false;
    if(intent.type==='cartoon'&&!item.type.cartoon)return false;
    if(intent.type==='anime'&&!item.type.anime)return false;
    return !term||item.text.includes(term);
  });
  results.sort((a,b)=>{
    const rank=x=>!term?0:x.title===term?3:x.title.startsWith(term)?2:1;
    return rank(b)-rank(a)||b.updated-a.updated;
  });
  // Show every matching result for all categories and title searches.
  // The dropdown is scrollable, so the full catalog remains searchable without truncation.
  box.innerHTML=results.length?results.map(({series:s})=>{
    const rating=Number(s.user_rating||0),count=Number(s.rating_count||0);
    const score=count?'<small class="search-rating"><b>★ '+rating.toFixed(1)+'/5</b><span>YUPIKX · '+count+' '+(count===1?'оценка':count<5?'оценки':'оценок')+'</span></small>':'<small class="search-rating search-rating-empty">☆ Пока без оценок</small>';
    return '<button type="button" class="search-result" data-search-series="'+s.id+'">'+(s.poster_url?'<img loading="lazy" decoding="async" fetchpriority="low" data-poster-slug="'+escapeHtml(s.slug||'')+'" src="'+escapeHtml(assetUrl(s.poster_url))+'" alt="">':'<span class="search-result-placeholder">Y</span>')+'<span class="search-result-copy"><b>'+escapeHtml(s.title)+'</b><small>'+escapeHtml([s.year||'',(s.genres||[]).slice(0,2).join(' · ')].filter(Boolean).join(' / '))+'</small>'+score+'</span><i>↗</i></button>';
  }).join(''):'<div class="search-empty">Ничего не найдено. Попробуйте другое название.</div>';
  box.classList.remove('hidden');
}
$('#searchResults').addEventListener('click',e=>{
  const button=e.target.closest('[data-search-series]');if(!button)return;
  const id=button.dataset.searchSeries;$('#searchInput').value='';$('#searchResults').classList.add('hidden');openSeries(id);
});
$('#searchInput').addEventListener('input',e=>{
  clearTimeout(searchDebounceTimer);
  const value=e.target.value;
  searchDebounceTimer=setTimeout(()=>renderSearchResults(value),140);
});
$('#searchInput').addEventListener('keydown',e=>{if(e.key==='Escape')$('#searchResults')?.classList.add('hidden');if(e.key==='Enter'){clearTimeout(searchDebounceTimer);renderSearchResults(e.target.value);const first=$('#searchResults [data-search-series]');if(first)first.click();else if(e.target.value.trim())showView('catalog')}});
document.addEventListener('click',e=>{if(!e.target.closest('.search-wrap'))$('#searchResults')?.classList.add('hidden')});
$('#sortSelect').addEventListener('change',()=>renderCatalog());
$('#genreFilter')?.addEventListener('change',e=>{selectedGenre=e.target.value;renderCatalog()});
$('#yearFilter')?.addEventListener('change',e=>{selectedYear=e.target.value;renderCatalog()});
async function loadRequests(){const list=$('#requestsList');if(!list)return;try{const d=await api(isYupikxMobileApp?'/api/guest/requests':'/api/requests');list.innerHTML=(d.requests||[]).map(r=>'<article class="request-card"><div><b>'+escapeHtml(r.title)+'</b><p>'+escapeHtml(r.details||'')+'</p><small>'+escapeHtml(r.status==='open'?'Открыто':r.status==='added'?'Добавлено':r.status==='approved'?'Одобрено':'Закрыто')+' · '+new Date(r.created_at).toLocaleDateString('ru-RU')+'</small></div>'+(isYupikxMobileApp?'':'<button type="button" class="request-vote'+(r.voted?' voted':'')+'" data-request-vote="'+r.id+'" '+(r.status!=='open'?'disabled':'')+'>♥ '+Number(r.votes||0)+'</button>')+'</article>').join('')||'<div class="empty-state">Пока нет предложений.</div>';if(isYupikxMobileApp){$('#requestForm')?.classList.add('hidden');if(!$('#requestGuestNote'))list.insertAdjacentHTML('beforebegin','<p class="guest-feature-note" id="requestGuestNote">Гостевой режим: предложения доступны для просмотра. Чтобы отправлять идеи и голосовать, войдите через Telegram.</p>');return}list.querySelectorAll('[data-request-vote]').forEach(b=>b.addEventListener('click',async()=>{b.disabled=true;try{const v=await api('/api/requests/'+b.dataset.requestVote+'/vote',{method:'POST'});b.textContent='♥ '+v.votes;b.classList.toggle('voted',v.voted)}catch(e){toast(e.message)}finally{b.disabled=false}}))}catch(e){list.innerHTML='<div class="empty-state">Не удалось загрузить предложения.</div>'}}
if(!isYupikxMobileApp)$('#requestForm')?.addEventListener('submit',async e=>{e.preventDefault();const title=$('#requestTitle').value.trim(),details=$('#requestDetails').value.trim();const button=e.target.querySelector('button[type="submit"]');button.disabled=true;try{await api('/api/requests',{method:'POST',body:JSON.stringify({title,details})});e.target.reset();toast('Предложение отправлено');await loadRequests()}catch(err){toast(err.message)}finally{button.disabled=false}});

load();
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void load()});
if(!isYupikxMobileApp)api('/api/favorites').then(d=>{favorites=new Set((d.series||[]).map(s=>Number(s.id)));if(allSeries.length){document.querySelectorAll('[data-fav]').forEach(b=>{const active=favorites.has(Number(b.dataset.fav));b.classList.toggle('is-favorite',active);b.setAttribute('aria-pressed',String(active))});renderRecommendations()}}).catch(()=>{});


if(isYupikxMobileApp){setTimeout(syncMobileSeriesNotifications,12000);setInterval(syncMobileSeriesNotifications,5*60*1000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncMobileSeriesNotifications()});document.querySelector('#yxOfflineRefresh')?.addEventListener('click',renderOfflineDownloads);}
