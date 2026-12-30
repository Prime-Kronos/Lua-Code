const tg=window.Telegram?.WebApp;
if(tg){tg.ready();tg.expand();}
let seriesCache=[],catalogsCache=[],importsCache=[],adminsCache=[];
const initData=tg?.initData||'';
const $=s=>document.querySelector(s);
async function api(url,opts={}){const r=await fetch(url,{...opts,headers:{'Content-Type':'application/json','X-Telegram-Init-Data':initData,...opts.headers}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||'Не удалось выполнить запрос');return d}
function toast(t){const e=$('#toast');e.textContent=t;e.classList.add('show');setTimeout(()=>e.classList.remove('show'),2200)}
function showDashboard(){if(!initData){$('#accessMessage').textContent='Откройте админ-панель через команду /admin в боте Yupikx.';return}$('#loginPanel').classList.add('hidden');$('#dashboard').classList.remove('hidden');refresh()}
$('#refreshBtn').addEventListener('click',()=>refresh());
$('#addCatalogBtn').addEventListener('click',()=>document.querySelector('[data-tab="add"]').click());
$('#logoutBtn').addEventListener('click',()=>{tg?.close();});
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x===b));['imports','internetArchive','series','add','admins','stats','broadcast','settings'].forEach(t=>$('#'+t+'Tab').classList.toggle('hidden',t!==b.dataset.tab))}));
async function refresh(){try{const d=await api('/api/admin/overview');$('#stats').innerHTML=[['Каталоги',d.catalogs??0],['Сериалы',d.series],['Эпизоды',d.episodes],['Черновики',d.drafts]].map(([a,b])=>'<div class="stat"><b>'+b+'</b><span>'+a+'</span></div>').join('');const sections=[loadImports,loadCatalogs,loadSeries,loadSeasons,loadEpisodes,loadAdmins,loadBroadcasts,loadSettings,loadAdminRequests,loadAdminReviews];const results=await Promise.allSettled(sections.map(fn=>fn()));const failed=results.filter(x=>x.status==='rejected').length;renderQualityStats(d);if(failed)toast('Не удалось обновить разделов: '+failed)}catch(e){$('#accessMessage').textContent=e.message;$('#loginPanel').classList.remove('hidden');$('#dashboard').classList.add('hidden')}}
async function loadImports(){const d=await api('/api/admin/imports');importsCache=d.imports;$('#importsList').innerHTML=d.imports.map(x=>'<article class="import-card"><div><b>'+esc(x.caption||('Telegram · '+x.media_kind))+'</b><p>'+esc(x.source_chat||'Неизвестный источник')+' · '+new Date(x.created_at).toLocaleString('ru-RU')+'</p><small>'+esc(x.source_type)+' · '+esc(x.media_kind)+' · '+esc(x.status)+'</small><p>ID файла: '+esc(x.telegram_file_id||'—')+'</p></div><div class="import-actions"><button data-status="'+x.id+'" data-value="reviewed">Проверено</button><button data-copy="'+x.id+'">Копировать ID</button><button data-status="'+x.id+'" data-value="archived">В архив</button></div></article>').join('')||'<div class="empty-state">Пока нет входящих файлов. Отправьте видео боту в личные сообщения.</div>';$('#episodeImport').innerHTML='<option value="">Выберите видео, отправленное боту</option>'+d.imports.filter(x=>x.telegram_file_id&&['video','animation','document'].includes(x.media_kind)).map(x=>'<option value="'+x.id+'">'+esc(x.caption||x.media_kind+' · '+x.id)+' · '+esc(x.media_kind)+'</option>').join('');$('#posterImport').innerHTML='<option value="">Постер: выберите загруженное фото</option>'+d.imports.filter(x=>x.telegram_file_id&&x.media_kind==='photo').map(x=>'<option value="'+x.id+'">'+esc(x.caption||'Фото · '+x.id)+'</option>').join('');
$('#importSearchForm').onsubmit=async e=>{
 e.preventDefault();
 const term=String(new FormData(e.currentTarget).get('q')||'').trim();
 const out=$('#importSearchResults');
 if(!term){out.textContent='Введите ID или название материала.';return}
 out.textContent='Ищем входящие материалы…';
 try{
  const d=await api('/api/admin/imports/search?q='+encodeURIComponent(term));
  out.innerHTML=d.imports.map(x=>'<article class="import-card"><div><b>'+esc(x.caption||('Telegram · '+x.media_kind))+'</b><p>Импорт №'+esc(x.id)+' · '+new Date(x.created_at).toLocaleString('ru-RU')+'</p><small>'+esc(x.source_type)+' · '+esc(x.media_kind)+' · '+esc(x.status)+'</small><p>'+((x.has_file)?'Файл сохранён в Telegram':'Файл не прикреплён')+(x.file_size?' · '+Number(x.file_size).toLocaleString('ru-RU')+' байт':'')+'</p></div></article>').join('')||'<div class="empty-state">Совпадений не найдено.</div>';
 }catch(err){out.textContent='Ошибка поиска: '+err.message}
};
document.querySelectorAll('[data-status]').forEach(b=>b.onclick=async()=>{await api('/api/admin/imports/'+b.dataset.status,{method:'PATCH',body:JSON.stringify({status:b.dataset.value})});toast('Статус обновлён');loadImports()});document.querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>{const x=d.imports.find(i=>String(i.id)===b.dataset.copy);navigator.clipboard?.writeText(x.telegram_file_id||'');toast('ID файла скопирован')})}
$('#posterImport').addEventListener('change',()=>{if($('#posterImport').value)$('#posterUrl').value='/api/media/'+$('#posterImport').value});
$('#episodeImport').addEventListener('change',()=>{const x=importsCache.find(i=>String(i.id)===$('#episodeImport').value);if(x){$('#episodeFileId').value=x.telegram_file_id||'';$('#episodeSourceKey').value='';$('#episodeVideoFile').value='';$('#episodeSourceType').value='manual'}});
$('#episodeVideoFile').addEventListener('change',async()=>{const file=$('#episodeVideoFile').files?.[0];if(!file)return;if(file.size>2*1024*1024*1024){toast('Максимальный размер — 2 ГБ');$('#episodeVideoFile').value='';return}$('#videoUploadStatus').textContent='Подготавливаем загрузку…';$('#episodeSourceKey').value='';try{const sign=await api('/api/admin/b2/upload-url',{method:'POST',body:JSON.stringify({filename:file.name,content_type:file.type||'application/octet-stream',size:file.size})});$('#videoUploadStatus').textContent='Загрузка '+file.name+'…';const put=await fetch(sign.upload_url,{method:'PUT',headers:{'Content-Type':file.type||'application/octet-stream'},body:file});if(!put.ok)throw new Error('Backblaze B2 отклонил загрузку: HTTP '+put.status);$('#episodeSourceKey').value=sign.source_key;$('#episodeSourceType').value='b2';$('#episodeFileId').value='';$('#episodeImport').value='';$('#videoUploadStatus').textContent='✓ Видео загружено в Backblaze B2. Теперь сохраните эпизод.';toast('Видео загружено')}catch(e){$('#videoUploadStatus').textContent='Ошибка загрузки: '+e.message;toast(e.message);$('#episodeVideoFile').value=''}});
async function loadCatalogs(){const d=await api('/api/admin/catalogs');catalogsCache=d.catalogs;const catalogMarkup=d.catalogs.map(c=>'<div class="catalog-admin-item"><div class="catalog-admin-info"><b>'+esc(c.title)+'</b><br><small>'+c.series_count+' сериал(ов)</small><span class="catalog-preview-tag tag-'+esc(c.badge_color||'gold')+'">'+(c.badge_label?esc(c.badge_label):'Без метки')+'</span></div><form class="catalog-badge-form" data-catalog-badge="'+c.id+'"><select name="badge_label"><option value="">Без метки</option>'+['Новинка','Популярное','Выбор редакции','Скоро','Обновление'].map(v=>'<option '+(c.badge_label===v?'selected':'')+'>'+v+'</option>').join('')+'</select><select name="badge_color"><option value="gold" '+((c.badge_color||'gold')==='gold'?'selected':'')+'>Золотой</option><option value="green" '+(c.badge_color==='green'?'selected':'')+'>Зелёный</option><option value="red" '+(c.badge_color==='red'?'selected':'')+'>Красный</option><option value="blue" '+(c.badge_color==='blue'?'selected':'')+'>Синий</option></select><button class="outline-btn compact-btn">Сохранить</button></form><div class="manage-actions"><small>ID '+c.id+'</small><button class="danger-btn" data-delete-catalog="'+c.id+'">Удалить</button></div></div>').join('')||'<p class="muted">Каталогов пока нет.</p>';$('#catalogList').innerHTML=catalogMarkup;$('#catalogBadgeList').innerHTML=catalogMarkup;document.querySelectorAll('[data-catalog-badge]').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();const v=Object.fromEntries(new FormData(f));try{await api('/api/admin/catalogs/'+f.dataset.catalogBadge,{method:'PATCH',body:JSON.stringify(v)});toast('Метка каталога сохранена');await loadCatalogs()}catch(err){toast(err.message)}}));$('#seriesCatalog').innerHTML='<option value="">Выберите каталог</option>'+d.catalogs.map(c=>'<option value="'+c.id+'">'+esc(c.title)+'</option>').join('')}
async function loadSeries(){const d=await api('/api/admin/series');seriesCache=d.series;$('#seriesList').innerHTML=d.series.map(s=>'<div class="series-row admin-edit-row"><div class="admin-edit-main"><b>'+esc(s.title)+'</b><small class="series-catalog-label">'+esc(s.catalog_title||'Без каталога')+'</small><small>'+esc(s.description||'Описание не добавлено')+'</small></div><span>'+esc(s.status)+' · '+(s.year||'—')+'</span><details class="inline-edit"><summary>Изменить</summary><form data-edit-series="'+s.id+'"><input name="title" value="'+esc(s.title)+'" required><textarea name="description" placeholder="Описание">'+esc(s.description||'')+'</textarea><button class="primary-btn compact-btn">Сохранить</button></form></details><button class="danger-btn" data-delete-series="'+s.id+'">Удалить</button></div>').join('')||'<div class="empty-state">Сериалов пока нет.</div>';$('#seasonSeries').innerHTML=d.series.map(s=>'<option value="'+s.id+'">'+esc(s.title)+'</option>').join('')}
async function loadSeasons(){const d=await api('/api/admin/seasons');const seasonOptions=d.seasons.map(x=>'<option value="'+x.id+'">'+esc(x.series_title)+' — сезон '+x.season_number+'</option>').join('');$('#episodeSeason').innerHTML=seasonOptions||'<option value="">Сначала добавьте сезон</option>';$('#bulkSeason').innerHTML='<option value="">Выберите сезон</option>'+seasonOptions;$('#seasonsList').innerHTML=d.seasons.map(x=>'<div class="manage-row"><div><b>'+esc(x.series_title)+' — сезон '+x.season_number+'</b><small>'+esc(x.title||'')+'</small></div><button class="danger-btn" data-delete-season="'+x.id+'">Удалить сезон</button></div>').join('')||'<p class="muted">Сезонов пока нет.</p>'}
async function loadEpisodes(){const d=await api('/api/admin/episodes');$('#episodesList').innerHTML=d.episodes.map(x=>'<div class="manage-row admin-episode-row"><div class="admin-edit-main"><b>'+esc(x.series_title)+' · S'+x.season_number+'E'+x.episode_number+' — '+esc(x.title)+'</b><small>'+(x.published?'В библиотеке':'Черновик')+' · '+(x.release_at&&new Date(x.release_at)>new Date()?'Откроется '+new Date(x.release_at).toLocaleString('ru-RU'):'Доступно сейчас')+'</small></div><details class="inline-edit"><summary>Изменить</summary><form data-edit-episode="'+x.id+'"><input name="title" value="'+esc(x.title)+'" required><textarea name="description" placeholder="Описание">'+esc(x.description||'')+'</textarea><input name="duration" value="'+esc(x.duration||'')+'" placeholder="Длительность"><input name="telegram_file_id" placeholder="Telegram file_id (из входящих файлов)"><label class="check"><input type="checkbox" name="publish"> Опубликовать после привязки видео</label><label>Задержка открытия заново</label><div class="release-timer-controls"><input name="release_delay_value" type="number" min="1" value="10"><select name="release_delay_unit"><option value="s">s · секунды</option><option value="m" selected>m · минуты</option><option value="h">h · часы</option><option value="d">d · дни</option></select></div><label class="check"><input type="checkbox" name="reset_release_timer"> Изменить таймер</label><label class="check"><input type="checkbox" name="release_instant"> Открыть сразу</label><button class="primary-btn compact-btn">Сохранить</button></form></details><button class="danger-btn" data-delete-episode="'+x.id+'">Удалить</button></div>').join('')||'<p class="muted">Эпизодов пока нет.</p>'}
async function loadAdmins(){const d=await api('/api/admin/admins');adminsCache=d.admins;const owner=String(tg?.initDataUnsafe?.user?.username||'').toLowerCase()===d.owner;$('#adminForm').classList.toggle('hidden',!owner);$('#adminsTabBtn').classList.toggle('hidden',!owner);$('#adminsList').innerHTML=d.admins.map(a=>'<article class="import-card"><div><b>@'+esc(a.username)+'</b><p>ID: '+esc(a.telegram_id)+' · '+new Date(a.created_at).toLocaleDateString('ru-RU')+'</p></div><div class="import-actions">'+(a.username.toLowerCase()===d.owner?'Владелец':'<button data-remove-admin="'+esc(a.telegram_id)+'">Отозвать доступ</button>')+'</div></article>').join('');document.querySelectorAll('[data-remove-admin]').forEach(b=>b.onclick=async()=>{if(!confirm('Отозвать доступ у администратора?'))return;try{await api('/api/admin/admins/'+b.dataset.removeAdmin,{method:'DELETE'});toast('Доступ отозван');loadAdmins()}catch(e){toast(e.message)}})}
$('#adminForm').addEventListener('submit',async e=>{e.preventDefault();const username=new FormData(e.target).get('username');try{await api('/api/admin/admins',{method:'POST',body:JSON.stringify({username})});e.target.reset();toast('Администратор добавлен');loadAdmins()}catch(err){toast(err.message)}});
$('#catalogForm').addEventListener('submit',async e=>{e.preventDefault();const b=Object.fromEntries(new FormData(e.target));try{await api('/api/admin/catalogs',{method:'POST',body:JSON.stringify(b)});e.target.reset();toast('Каталог создан');await loadCatalogs()}catch(err){toast(err.message)}});
$('#seriesForm').addEventListener('submit',async e=>{e.preventDefault();const f=new FormData(e.target),b=Object.fromEntries(f);b.genres=(b.genres||'').split(',').map(x=>x.trim()).filter(Boolean);b.featured=f.has('featured');b.year=Number(b.year)||null;b.catalog_id=Number(b.catalog_id)||null;try{await api('/api/admin/series',{method:'POST',body:JSON.stringify(b)});e.target.reset();toast('Сериал создан');refresh()}catch(err){toast(err.message)}});
$('#seasonForm').addEventListener('submit',async e=>{e.preventDefault();const b=Object.fromEntries(new FormData(e.target));b.series_id=Number(b.series_id);b.season_number=Number(b.season_number);try{await api('/api/admin/seasons',{method:'POST',body:JSON.stringify(b)});e.target.reset();toast('Сезон добавлен');await loadSeasons()}catch(err){toast(err.message)}});
function delaySeconds(value,unit){return Math.min(31536000,Math.round(Math.max(0,Number(value)||0)*({s:1,m:60,h:3600,d:86400}[unit]||0)))}
$('#releaseInstantBtn').addEventListener('click',()=>{$('#releaseDelayValue').value='';$('#releaseDelayValue').disabled=true;$('#releaseDelayUnit').disabled=true;toast('Будет доступно сразу')});
$('#releaseDelayValue').addEventListener('input',()=>{$('#releaseDelayValue').disabled=false;$('#releaseDelayUnit').disabled=false});
$('#episodeForm').addEventListener('reset',()=>{setTimeout(()=>{$('#releaseDelayValue').disabled=false;$('#releaseDelayUnit').disabled=false},0)});
document.addEventListener('submit',async e=>{
 const sf=e.target.closest('[data-edit-series]');
 if(sf){e.preventDefault();const body=Object.fromEntries(new FormData(sf));try{await api('/api/admin/series/'+sf.dataset.editSeries,{method:'PATCH',body:JSON.stringify(body)});toast('Сериал обновлён');await refresh()}catch(err){toast(err.message)}return}
 const ef=e.target.closest('[data-edit-episode]');
 if(ef){e.preventDefault();const f=new FormData(ef),body={title:f.get('title'),description:f.get('description'),duration:f.get('duration'),telegram_file_id:f.get('telegram_file_id'),publish:f.has('publish')};if(f.has('reset_release_timer'))body.release_delay_seconds=f.has('release_instant')?0:delaySeconds(f.get('release_delay_value'),f.get('release_delay_unit'));try{await api('/api/admin/episodes/'+ef.dataset.editEpisode,{method:'PATCH',body:JSON.stringify(body)});toast('Эпизод обновлён');await refresh()}catch(err){toast(err.message)}return}
});

$('#bulkUploadBtn').addEventListener('click',async()=>{
 const seasonId=Number($('#bulkSeason').value),startNo=Math.max(1,Number($('#bulkStartNumber').value)||1);
 const raw=($('#bulkFileIds').value||'').split(/\r\n|\n|\r/);
 const rows=raw.map((line,index)=>({line:index+1,raw:line.trim()})).filter(x=>x.raw).map(x=>{
  const split=x.raw.indexOf('|');
  const fileId=(split<0?x.raw:x.raw.slice(0,split)).trim();
  const title=split<0?'':x.raw.slice(split+1).trim();
  return {...x,fileId,title};
 });
 if(!seasonId){toast('Сначала выберите сезон');return}
 if(!rows.length){toast('Вставьте хотя бы один Telegram file_id');return}
 const seen=new Set(),invalid=[];
 for(const row of rows){
  if(!row.fileId||/\s/.test(row.fileId))invalid.push('Строка '+row.line+': некорректный file_id');
  else if(seen.has(row.fileId))invalid.push('Строка '+row.line+': повторяющийся file_id');
  else seen.add(row.fileId);
 }
 if(invalid.length){$('#bulkUploadStatus').textContent=invalid.join(' · ');toast('Проверьте список file_id');return}
 const btn=$('#bulkUploadBtn');btn.disabled=true;let done=0,failed=[];
 try{
  for(let i=0;i<rows.length;i++){
   const row=rows[i],episodeNo=startNo+i;
   const title=row.title||('Серия '+episodeNo);
   $('#bulkUploadStatus').textContent='Создание серии '+(i+1)+'/'+rows.length+'…';
   try{
    await api('/api/admin/episodes',{method:'POST',body:JSON.stringify({
     season_id:seasonId,episode_number:episodeNo,title,
     telegram_file_id:row.fileId,published:$('#bulkPublish').checked,
     release_delay_seconds:0
    })});
    done++;
   }catch(err){failed.push('Строка '+row.line+': '+err.message)}
   $('#bulkUploadStatus').textContent='Создано '+done+' из '+rows.length+'. '+(failed.length?'Ошибок: '+failed.length:'');
  }
  toast('Создано серий: '+done+(failed.length?', ошибок: '+failed.length:''));
  await refresh();
  if(failed.length)$('#bulkUploadStatus').textContent='Успешно: '+done+'. Не удалось: '+failed.join(' | ');
  else {$('#bulkFileIds').value='';$('#bulkUploadStatus').textContent='✓ Все '+done+' серий созданы и добавлены.'}
 }finally{btn.disabled=false}
});

$('#episodeForm').addEventListener('submit',async e=>{e.preventDefault();const f=new FormData(e.target),b=Object.fromEntries(f);const imp=importsCache.find(x=>String(x.id)===String(b.import_id));if(imp)b.telegram_file_id=imp.telegram_file_id;delete b.import_id;delete b.video_file;b.season_id=Number(b.season_id);b.episode_number=Number(b.episode_number);b.published=f.has('published');b.release_delay_seconds=$('#releaseDelayValue').disabled?0:delaySeconds(f.get('release_delay_value'),f.get('release_delay_unit'));if(!b.source_key&&!b.telegram_file_id&&!b.source_url){toast('Загрузите видео в Backblaze B2, выберите файл из Telegram или укажите ссылку');return}try{await api('/api/admin/episodes',{method:'POST',body:JSON.stringify(b)});e.target.reset();$('#episodeSourceKey').value='';$('#videoUploadStatus').textContent='Можно загрузить видео до 2 ГБ. Загрузка идёт напрямую в хранилище.';toast('Эпизод сохранён');refresh()}catch(err){toast(err.message)}});
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-delete-series],[data-delete-season],[data-delete-episode],[data-delete-catalog]');
 if(!b)return;
 const kind=b.hasAttribute('data-delete-series')?'series':b.hasAttribute('data-delete-season')?'season':b.hasAttribute('data-delete-episode')?'episode':'catalog';
 const id=b.dataset['delete'+kind.charAt(0).toUpperCase()+kind.slice(1)];
 const labels={series:'сериал вместе со всеми сезонами и сериями',season:'сезон вместе со всеми его сериями',episode:'эту серию',catalog:'каталог'};
 if(!confirm('Удалить '+labels[kind]+'? Это действие нельзя отменить.'))return;
 try{await api('/api/admin/'+(kind==='series'?'series':kind==='season'?'seasons':kind==='episode'?'episodes':'catalogs')+'/'+id,{method:'DELETE'});toast('Удалено');await refresh()}catch(err){toast(err.message)}
});

function renderQualityStats(d){const items=[['Всего пользователей',d.users],['Активны за 7 дней',d.active7],['Активны за 30 дней',d.active30],['Новые за 7 дней',d.new7],['Сериалов',d.series],['Эпизодов',d.episodes],['Выдано серий',d.deliveries],['Черновики',d.drafts],['Открытые предложения',d.openRequests],['Подписки на серии',d.subscribers],['Открытия карточек',d.seriesViews]];$('#qualityStats').innerHTML=items.map(([label,value])=>'<article class="quality-stat"><span>'+label+'</span><b>'+Number(value||0).toLocaleString('ru-RU')+'</b><small>Yupikx Library</small></article>').join('');$('#topSeriesStats').innerHTML=(d.topSeries||[]).map((x,i)=>'<div class="manage-row"><b>'+(i+1)+'. '+esc(x.title)+'</b><span>'+Number(x.views||0).toLocaleString('ru-RU')+' открытий</span></div>').join('')||'<p class="muted">Статистика появится после новых открытий карточек.</p>'}
async function loadAdminReviews(){const d=await api('/api/admin/reviews');const el=$('#reviewsAdminList');if(!el)return;el.innerHTML=(d.reviews||[]).map(r=>'<article class="broadcast-card"><div><b>'+esc(r.series_title)+' · '+Number(r.rating)+'/5</b><p>'+esc(r.body)+'</p><small>@'+esc(r.username||r.first_name||'user')+' · '+new Date(r.created_at).toLocaleString('ru-RU')+'</small></div><div class="import-actions"><button data-review-status="approved" data-review-id="'+r.id+'">Одобрить</button><button data-review-status="rejected" data-review-id="'+r.id+'">Отклонить</button></div></article>').join('')||'<p class="muted">Нет отзывов на модерации.</p>';el.querySelectorAll('[data-review-id]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api('/api/admin/reviews/'+b.dataset.reviewId,{method:'PATCH',body:JSON.stringify({status:b.dataset.reviewStatus})});toast(b.dataset.reviewStatus==='approved'?'Отзыв опубликован':'Отзыв отклонён');await loadAdminReviews()}catch(e){toast(e.message)}finally{b.disabled=false}})}
async function loadAdminRequests(){const d=await api('/api/admin/requests');$('#requestsAdminList').innerHTML=(d.requests||[]).map(r=>'<article class="broadcast-card"><div><b>'+esc(r.title)+'</b><p>'+esc(r.details||'')+'</p><small>@'+esc(r.username||'user')+' · '+Number(r.votes||0)+' голосов · '+new Date(r.created_at).toLocaleDateString('ru-RU')+'</small></div><div class="import-actions"><select data-request-status="'+r.id+'"><option value="open" '+(r.status==='open'?'selected':'')+'>Открыто</option><option value="approved" '+(r.status==='approved'?'selected':'')+'>Одобрено</option><option value="added" '+(r.status==='added'?'selected':'')+'>Добавлено</option><option value="rejected" '+(r.status==='rejected'?'selected':'')+'>Отклонено</option></select><button class="outline-btn compact-btn" data-save-request="'+r.id+'">Сохранить</button></div></article>').join('')||'<p class="muted">Предложений пока нет.</p>';document.querySelectorAll('[data-save-request]').forEach(b=>b.onclick=async()=>{const id=b.dataset.saveRequest,status=$('[data-request-status="'+id+'"]').value;try{await api('/api/admin/requests/'+id,{method:'PATCH',body:JSON.stringify({status})});toast('Статус предложения обновлён');await loadAdminRequests()}catch(e){toast(e.message)}})}
async function loadSettings(){const d=await api('/api/admin/settings');$('#requiredChannel').value=d.required_channel?'@'+d.required_channel:''}
async function loadBroadcasts(){const d=await api('/api/admin/broadcasts');$('#broadcastList').innerHTML=d.broadcasts.map(x=>'<article class="broadcast-card"><div><b>Рассылка #'+x.id+'</b><p>'+esc(x.message.slice(0,180))+'</p><small>'+new Date(x.scheduled_at).toLocaleString('ru-RU')+' · '+esc(x.status)+'</small><small>Отправлено: '+x.sent_count+' · Ошибок: '+x.failed_count+'</small></div>'+(x.status==='scheduled'||x.status==='sending'?'<button class="danger-btn" data-cancel-broadcast="'+x.id+'">Отменить</button>':'')+'</article>').join('')||'<p class="muted">Рассылок пока нет.</p>';document.querySelectorAll('[data-cancel-broadcast]').forEach(b=>b.onclick=async()=>{if(!confirm('Отменить эту рассылку?'))return;try{await api('/api/admin/broadcasts/'+b.dataset.cancelBroadcast+'/cancel',{method:'POST'});toast('Рассылка отменена');loadBroadcasts()}catch(e){toast(e.message)}})}
$('#subscriptionForm').addEventListener('submit',async e=>{e.preventDefault();const required_channel=new FormData(e.target).get('required_channel');try{await api('/api/admin/settings',{method:'PUT',body:JSON.stringify({required_channel})});toast(required_channel?'Обязательная подписка включена':'Проверка подписки отключена')}catch(err){toast(err.message)}});
$('#broadcastForm').addEventListener('submit',async e=>{e.preventDefault();const f=new FormData(e.target);const scheduled_at=new Date(f.get('scheduled_at'));if(scheduled_at.getTime()<Date.now()-30000){toast('Выберите время в будущем');return}try{await api('/api/admin/broadcasts',{method:'POST',body:JSON.stringify({message:f.get('message'),scheduled_at:scheduled_at.toISOString()})});e.target.reset();toast('Рассылка запланирована');loadBroadcasts()}catch(err){toast(err.message)}});

function esc(v=''){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}

$('#iaSearchForm').addEventListener('submit', async e => {
  e.preventDefault();
  const q = String(new FormData(e.target).get('q') || '').trim();
  const status = $('#iaSearchStatus'), results = $('#iaResults'), btn = $('#iaSearchBtn');
  if (q.length < 2) { toast('Введите минимум 2 символа'); return; }
  btn.disabled = true; status.textContent = 'Ищем в Internet Archive и проверяем лицензии…'; results.innerHTML = '';
  try {
    const d = await api('/api/admin/internet-archive/search?q=' + encodeURIComponent(q));
    status.textContent = d.note || 'Результаты Internet Archive';
    results.innerHTML = (d.results || []).map((x, i) => '<article class="import-card"><div><b>' + esc(x.title) + '</b><p>' + esc(x.year || 'Год не указан') + ' · ' + esc(x.license_name) + ' · ' + (Number(x.file_size || 0) / 1048576).toFixed(1) + ' МБ</p><small>' + esc(x.filename) + (x.telegram_remote_upload_eligible ? ' · до 50 МБ' : ' · большой файл: внешний просмотр') + '</small><p>' + esc(x.description || 'Описание отсутствует') + '</p><a href="' + esc(x.details_url) + '" target="_blank" rel="noopener">Карточка Internet Archive</a></div><div class="import-actions"><button type="button" data-ia-use="' + i + '">Вставить в эпизод</button></div></article>').join('') || '<div class="empty-state">Не найдено видео с подходящей открытой лицензией и оригинальным видеофайлом.</div>';
    window.__yupikxIAResults = d.results || [];
    results.querySelectorAll('[data-ia-use]').forEach(b => b.addEventListener('click', () => {
      const x = window.__yupikxIAResults[Number(b.dataset.iaUse)];
      if (!x) return;
      $('#episodeForm').elements.source_url.value = x.source_url;
      $('#episodeForm').elements.title.value = x.title + (x.year ? ' (' + x.year + ')' : '');
      $('#episodeForm').elements.description.value = x.description || '';
      $('#episodeForm').elements.duration.value = x.duration || '';
      $('#episodeSourceType').value = 'internet_archive';
      $('#episodeFileId').value = '';
      $('#episodeSourceKey').value = '';
      $('#episodeImport').value = '';
      $('#episodeVideoFile').value = '';
      document.querySelector('[data-tab="add"]').click();
      $('#episodeForm').scrollIntoView({behavior:'smooth',block:'start'});
      toast('Ссылка и метаданные вставлены. Выберите сезон и номер серии.');
    }));
  } catch (err) {
    status.textContent = 'Ошибка поиска: ' + err.message;
    results.innerHTML = '';
  } finally { btn.disabled = false; }
});

showDashboard();

