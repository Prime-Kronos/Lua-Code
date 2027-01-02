import { Chess } from 'chess.js';
import './style.css';

const chess = new Chess();
const glyph = {wk:'♔',wq:'♕',wr:'♖',wb:'♗',wn:'♘',wp:'♙',bk:'♚',bq:'♛',br:'♜',bb:'♝',bn:'♞',bp:'♟'};

const pieceSvg = (type, color) => {
  const fill = color === 'w' ? '#fffdf4' : '#252522';
  const stroke = color === 'w' ? '#5b5a54' : '#d0cdbf';
  const shapes = {
    p:'<circle cx="50" cy="22" r="11"/><path d="M40 36h20l5 17-8 9 12 19H31l12-19-8-9z"/>',
    r:'<path d="M25 18h12v12h8V18h10v12h8V18h12v22H25z"/><path d="M31 42h38l-5 32 9 10H27l9-10z"/>',
    n:'<path d="M27 79c5-17 7-28 17-39l-7-13 18-9 14 10 7 19-7 13 7 19z"/><path d="M43 42c8-8 17-8 24-2l-8 12-13-1z"/>',
    b:'<path d="M50 12c-13 9-15 21-5 32l-9 11 8 13-13 15h38L56 68l8-13-9-11c10-11 8-23-5-32z"/><path d="m44 30 12 13" fill="none" stroke-width="5"/>',
    q:'<circle cx="22" cy="20" r="6"/><circle cx="39" cy="12" r="6"/><circle cx="61" cy="12" r="6"/><circle cx="78" cy="20" r="6"/><path d="m22 29 9 42h38l9-42-18 16-10-27-10 27z"/><path d="M30 76h40v8H30z"/>',
    k:'<path d="M45 9h10v12h12v9H55v12h-10V30H33v-9h12z"/><path d="M36 47h28l-4 17 12 17H28l12-17z"/>'
  };
  return '<svg class="piece-svg '+(color==='w'?'piece-white':'piece-black')+'" viewBox="0 0 100 100" aria-hidden="true"><g fill="'+fill+'" stroke="'+stroke+'" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round">'+shapes[type]+'</g><path d="M25 86h50" stroke="'+stroke+'" stroke-width="4" stroke-linecap="round"/></svg>';
};
let botEnabled = true, botThinking = false, botTimer = null;
const pieceValue = {p:100,n:310,b:330,r:500,q:900,k:20000};
function evaluateForWhite() {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -20000 : 20000;
  if (chess.isDraw()) return 0;
  let score = 0;
  const center = new Set(['d4','e4','d5','e5']);
  chess.board().forEach((row, ri) => row.forEach((p, fi) => {
    if (!p) return;
    const value = pieceValue[p.type] + (center.has('abcdefgh'[fi] + (8-ri)) ? 18 : 0);
    score += p.color === 'w' ? value : -value;
  }));
  return score;
}
function playBot() {
  if (!botEnabled || chess.turn() !== 'b' || chess.isGameOver() || botThinking) return;
  botThinking = true; selected = null; legal = [];
  $('#status').textContent = 'Бот 500 Elo думает…';
  $('#turn').textContent = 'Ход бота';
  renderBoard();
  botTimer = window.setTimeout(() => {
    const moves = chess.moves({verbose:true});
    if (!moves.length) { botThinking = false; renderBoard(); return; }
    let chosen;
    // На уровне около 500 Elo бот регулярно допускает позиционные ошибки.
    if (Math.random() < 0.34) {
      chosen = moves[Math.floor(Math.random()*moves.length)];
    } else {
      const ranked = moves.map(move => {
        chess.move(move);
        const score = evaluateForWhite();
        chess.undo();
        return {move, score: score + (Math.random()-.5)*310};
      }).sort((a,b) => a.score-b.score);
      chosen = ranked[Math.floor(Math.random()*Math.min(4,ranked.length))].move;
    }
    chess.move({from:chosen.from,to:chosen.to,...(chosen.promotion ? {promotion:chosen.promotion} : {})});
    botThinking = false;
    renderBoard();
    if (!chess.isGameOver()) $('#status').textContent = 'Твой ход. Бот играет чёрными.';
  }, 420 + Math.random()*380);
}


// Все варианты ниже проверяются движком chess.js при проигрывании по ходам.
const openings = [
  {name:'Русская партия (защита Петрова)',tag:'КЛАССИКА',desc:'Надёжная контратака за чёрных.',idea:'Чёрные не защищают пешку e5, а отвечают ударом по e4. После 3.Кxe5 сначала нужно сыграть ...d6 и прогнать коня. Не забирай пешку e4 слишком рано: это позволяет белым сыграть Фe2.',moves:['e4','e5','Nf3','Nf6','Nxe5','d6','Nf3','Nxe4','d4','d5','Bd3']},
  {name:'Испанская партия',tag:'КЛАССИКА',desc:'Давление на коня c6 и центр.',idea:'Слон b5 давит на защитника пешки e5. Белые обычно готовят рокировку и постепенно усиливают давление на центр.',moves:['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7']},
  {name:'Итальянская партия',tag:'КЛАССИКА',desc:'Быстрое развитие и атака на f7.',idea:'Слон выходит на c4 и смотрит на слабое поле f7. Развивай фигуры, контролируй центр и готовь короткую рокировку.',moves:['e4','e5','Nf3','Nc6','Bc4','Bc5','c3','Nf6','d3']},
  {name:'Гамбит короля',tag:'ГАМБИТ',desc:'Белые жертвуют пешку ради активности.',idea:'Ход f4 предлагает пешку e5. Белые стремятся открыть линии и быстро атаковать, но должны учитывать ослабление собственного короля.',moves:['e4','e5','f4','exf4','Nf3','g5','h4']},
  {name:'Ферзевый гамбит',tag:'КЛАССИКА',desc:'Борьба за центр ходом c4.',idea:'Белые предлагают пешку c4, чтобы отвлечь пешку d5 и получить сильный центр. Это не обязательная жертва: после ...e6 чёрные могут просто удерживать центр.',moves:['d4','d5','c4','e6','Nc3','Nf6','Bg5','Be7']},
  {name:'Бонгклауд',tag:'МЕМ',desc:'Король отправляется в центр: 2.Кре2.',idea:'Шуточный дебют. Ранний выход короля нарушает обычные принципы безопасности, поэтому в серьёзной партии так почти не играют.',moves:['e4','e5','Ke2']},
  {name:'Гамбит Хэллоуин',tag:'МЕМ',desc:'Жертва коня ради пешечного центра.',idea:'Белые отдают коня на e5, чтобы получить несколько пешек и пространство в центре. Идея рискованная: важно использовать темп для развития.',moves:['e4','e5','Nf3','Nc6','Nc3','Nf6','Nxe5']},
  {name:'Атака натрия',tag:'МЕМ',desc:'Необычный первый ход конём: 1.Кa3.',idea:'Редкий шуточный дебют. Конь на краю доски влияет на центр меньше, чем при обычном развитии, но ход легален.',moves:['Na3']},
  {name:'Двойной Бонгклауд',tag:'МЕМ',desc:'Оба короля выходят гулять в центр.',idea:'После 1.e4 e5 2.Кре2 чёрные отвечают 2...Кре7. Это шуточное зеркальное повторение идеи Бонгклауда: оба игрока добровольно отказываются от ранней безопасности короля.',moves:['e4','e5','Ke2','Ke7']},
  {name:'Дебют Гроба',tag:'МЕМ',desc:'Пешка g4 с первого хода — вызов здравому смыслу.',idea:'Ход g4 сразу ослабляет королевский фланг и оставляет пешку h4 уязвимой. Идея — застать соперника врасплох, но позиционно это рискованно.',moves:['g4','d5','Bg2','Bxg4']},
  {name:'Дебют Амара',tag:'МЕМ',desc:'Конь отправляется на край доски: 1.Кh3.',idea:'Конь h3 выглядит странно и пока почти не борется за центр. Позже его можно перевести на f4 или g5, но соперник получает время занять центр.',moves:['Nh3','d5','g3','e5','f4']},
  {name:'Дебют Уэра',tag:'МЕМ',desc:'Начинаем с крайней пешки: 1.a4.',idea:'Ход a4 не помогает развитию фигур и почти не борется за центр. Это редкий провокационный старт, рассчитанный на неожиданность.',moves:['a4','e5','h4','d5']},
  {name:'Дебют Сокольского',tag:'МЕМ',desc:'Фланговый выпад пешкой b4.',idea:'Белые сразу занимают пространство на ферзевом фланге и могут развить слона на b2. Но центр пока остаётся сопернику.',moves:['b4','e5','Bb2']},
  {name:'Дебют Барнса',tag:'МЕМ',desc:'Ранний выпад пешки f: 1.f3.',idea:'Пешка f3 ослабляет диагональ к королю и мешает развитию коня g1. Это сомнительный, но вполне легальный способ удивить соперника.',moves:['f3','e5','Kf2']},
  {name:'Дебют Берда',tag:'МЕМ',desc:'Пешка f4 с первого хода.',idea:'Белые сразу занимают поле e5 и открывают возможность атаки на королевском фланге, но ослабляют диагональ e1–h4 и рискуют королём.',moves:['f4','d5','Nf3','Nf6']},
  {name:'Дебют Данста',tag:'МЕМ',desc:'Первый ход конём: 1.Кc3.',idea:'Конь развивается к центру, но пешки пока не заняли центральные поля. Дебют необычен, хотя сам ход вполне разумен.',moves:['Nc3','d5','e4']},
  {name:'Дебют Клеменца',tag:'МЕМ',desc:'Начинаем с пешки a3.',idea:'Ход a3 почти не влияет на центр и развитие. Иногда белые готовят b4, но обычно тратят темп без немедленной необходимости.',moves:['a3','e5','h3','d5']},
  {name:'Дебют Вангера',tag:'МЕМ',desc:'Пешка h4 с первого хода.',idea:'Ход h4 сразу бросает вызов пешкам королевского фланга. Он не помогает контролировать центр и может создать слабости вокруг белого короля.',moves:['h4','e5','a3','d5']},
  {name:'Гамбит Джерома',tag:'МЕМ',desc:'Слон жертвуется на f7 ради хаоса.',idea:'Белые отдают слона ходом Bxf7+, заманивая короля на f7. Это эффектная, но объективно сомнительная атака: без точной игры жертва не окупается.',moves:['e4','e5','Nf3','Nc6','Bc4','Bc5','Bxf7+','Kxf7']},
  {name:'Мат пастуха',tag:'МЕМ',desc:'Быстрая атака на слабое поле f7.',idea:'Ферзь и слон вместе атакуют f7. Новички часто попадаются, но опытный соперник легко отражает угрозу и может получить темпы на ферзя.',moves:['e4','e5','Bc4','Nc6','Qh5','Nf6','Qxf7#']},
  {name:'Ловушка Легаля',tag:'МЕМ',desc:'Красивая комбинация с жертвой ферзя.',idea:'В классическом варианте белые заманивают соперника на взятие ферзя, а затем ставят мат лёгкими фигурами. Здесь показано начало комбинации; не повторяй её без проверки позиции.',moves:['e4','e5','Nf3','d6','Bc4','Bg4','Nc3','g6','Nxe5','Bxd1','Bxf7+','Ke7','Nd5#']},
  {name:'Дебют Петра Первого',tag:'МЕМ',desc:'Реформы начинаются с захвата центра.',idea:'Авторский исторический дебют. Белые занимают центр пешками, развивают коней и слона, затем готовят рокировку. Название отсылает к реформам Петра I, а не к реальному историческому шахматному дебюту.',moves:['e4','e5','Nf3','Nc6','Bc4','Bc5','c3','Nf6','d4','exd4','cxd4']},
  {name:'Дебют Чингисхана',tag:'МЕМ',desc:'Степное наступление: давление на центр и фланги.',idea:'Авторский дебют. Сначала укрепи центр, затем развивай фигуры и готовь рокировку. Не бросай все пешки вперёд без поддержки: армия должна наступать согласованно.',moves:['d4','Nf6','c4','e6','Nc3','Bb4','e3','O-O','Bd3','d5','Nf3','c5','O-O']},
  {name:'Дебют Наполеона',tag:'МЕМ',desc:'Ранняя атака ферзём и слоном.',idea:'Авторский атакующий вариант. Белые быстро нацеливаются на f7, но ранний выход ферзя позволяет сопернику развиваться с темпом. Используй его как учебный пример атаки, а не как гарантированную победу.',moves:['e4','e5','Qh5','Nc6','Bc4','g6','Qf3','Nf6','Ne2','Bg7','d3','O-O']},
  {name:'Дебют Юлия Цезаря',tag:'МЕМ',desc:'Легионы занимают центр, фланги поддерживают наступление.',idea:'Авторский вариант на основе открытой игры. Белые меняют центральную пешку, развивают коней и выводят слона, стараясь сохранить инициативу. Побеждает координация, а не одинокая атака.',moves:['e4','e5','Nf3','Nc6','d4','exd4','Nxd4','Nf6','Nc3','Bb4','Nxc6','bxc6','Bd3']},
  {name:'Дебют Александра Македонского',tag:'МЕМ',desc:'Быстрое развитие и давление на ключевые поля.',idea:'Авторский учебный вариант. Белые открывают центр и выводят фигуры, а затем готовят развитие слона и рокировку. Старайся не начинать атаку, пока основные фигуры не готовы.',moves:['e4','e5','Nf3','Nc6','d4','exd4','Nxd4','Bc5','Be3','Qf6','c3','Nge7']},
  {name:'Дебют Тамерлана',tag:'МЕМ',desc:'Терпеливое укрепление центра перед контрударом.',idea:'Авторский вариант на основе славянской структуры. Чёрные поддерживают пешку d5 и развивают фигуры. Идея — не спешить с атакой, а подготовить надёжный контрудар в центре.',moves:['d4','d5','c4','c6','Nc3','Nf6','Nf3','e6','Bg5','Be7','e3','O-O']},
  {name:'Дебют Викингов',tag:'МЕМ',desc:'Рискованный гамбит и наступление пешками.',idea:'Авторская подача королевского гамбита. Белые жертвуют пешку ради открытых линий, затем продвигают h-пешку. Продолжай только при развитии фигур: без него атака может захлебнуться.',moves:['e4','e5','f4','exf4','Nf3','g5','h4','g4','Ne5','Nf6','d4','d6']},
  {name:'Дебют Клеопатры',tag:'МЕМ',desc:'Точный размен в центре и давление ферзём.',idea:'Авторский вариант с ранним выходом слона и разменом коня f6. Белые пытаются использовать ослабление королевского фланга чёрных, но должны закончить развитие и не оставлять короля в центре.',moves:['d4','Nf6','Bg5','e6','e4','h6','Bxf6','Qxf6','Nc3','Bb4','Qd2']},
  {name:'Дебют Дария',tag:'МЕМ',desc:'Сицилийская структура с подготовкой контрудара.',idea:'Авторский исторический вариант на основе сицилианской защиты. Чёрные отдают центральную пешку за активность фигур и готовят ...e6. Важно бороться за центр и не отставать в развитии.',moves:['e4','c5','Nf3','d6','d4','cxd4','Nxd4','Nf6','Nc3','a6','Be3','e6']}
];

let selected = null, legal = [], flipped = false, mode = 'classic';
let activeOpening = null, practiceIndex = 0;
const app = document.querySelector('#app');
app.innerHTML = `
<header class="topbar"><div class="brand"><div class="brand-mark"><img src="/brand.svg" alt="Логотип" /></div><div><div class="brand-name">Шахматы Чингисхана</div><div class="brand-sub">СТРАТЕГИЯ · ЧЕСТЬ · ПОБЕДА</div></div></div><div class="top-actions"><button class="icon-btn" id="home-btn" title="Главная" aria-label="Главная"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg><span>Главная</span></button></div></header>
<section id="home-screen"><div class="hero"><div><div class="eyebrow">ТВОЯ ДОСКА. ТВОИ ПРАВИЛА.</div><h1>Искусство шахмат.<br><em>Дух победителя.</em></h1><p>Классические партии и мемные дебюты в одной игре. Выбирай режим и начинай сражение.</p></div><div class="hero-mark"><img src="/brand.svg" alt="" /></div></div><div class="section-label">Выбери режим игры</div><div class="mode-grid"><button class="mode-card" data-mode="classic"><div class="mode-icon"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8 4 3 5-7 5 7 4-3-2 12H5z"/><path d="M5 20h14"/></svg></div><div class="mode-copy"><h2>Классические шахматы</h2><p>Настоящие шахматные дебюты, стратегия и игра вдвоём на одном устройстве.</p></div><span class="mode-cta">Играть <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/><path d="M9 12h11"/></svg></span></button><button class="mode-card meme" data-mode="meme"><div class="mode-icon"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg></div><div class="mode-copy"><h2>Мемные шахматы</h2><p>Необычные дебюты, рискованные идеи и шуточные варианты.</p></div><span class="mode-cta">Играть <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/><path d="M9 12h11"/></svg></span></button></div><div class="home-bottom"><span>Создано для тех, кто любит играть с умом.</span><span class="online-pill"><i class="dot"></i> Сетевая игра — в разработке</span></div></section>
<section id="game-screen" class="hidden"><button class="secondary-btn back-btn" id="back"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/><path d="M9 12h11"/></svg><span>Назад к режимам</span></button><main class="game-layout"><section class="game-panel"><div class="game-head"><div><div class="game-title" id="game-title">Классическая партия</div><div class="game-sub" id="game-sub">ПАРТИЯ ПРОТИВ БОТА · 500 ELO</div></div><span class="turn-pill" id="turn">Ход белых</span></div><div class="player-card bot-card" id="bot-player"><div class="player-avatar bot-avatar">♟</div><div class="player-meta"><strong>Соперник</strong><small>Компьютер · уровень 500 Elo</small></div><span class="player-rating">500</span></div><div class="board-frame"><div id="board" class="board"></div></div><div class="player-card human-card active-turn" id="human-player"><div class="player-avatar human-avatar">♙</div><div class="player-meta"><strong>Белые · Ты</strong><small>Игрок за белых</small></div><span class="player-rating">YOU</span></div><div class="board-coords"><span>a</span><span>b</span><span>c</span><span>d</span><span>e</span><span>f</span><span>g</span><span>h</span></div><div class="game-controls"><button class="primary-btn" id="reset"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3"/></svg><span>Новая партия</span></button><button class="secondary-btn" id="undo"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-2"/></svg><span>Отменить ход</span></button><button class="secondary-btn" id="opponent"><span>Бот · 500 Elo</span></button><button class="secondary-btn" id="flip"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3 4 7l4 4"/><path d="M4 7h13a3 3 0 0 1 3 3v1"/><path d="m16 21 4-4-4-4"/><path d="M20 17H7a3 3 0 0 1-3-3v-1"/></svg><span>Перевернуть доску</span></button></div><p class="game-status" id="status">Выбери фигуру, затем клетку для хода.</p></section><aside class="info-panel"><h3 id="side-title">Партия</h3><p class="info-note" id="side-note">Соблюдай правила, думай на несколько ходов вперёд и защищай короля.</p><div class="stat-row"><span>Режим</span><b id="mode-label">Классика</b></div><div class="stat-row"><span>Сделано ходов</span><b id="move-count">0</b></div><div class="stat-row"><span>Статус</span><b id="game-state">В игре</b></div><div class="opening-list" id="opening-section"><div class="section-label">Изучи дебют</div><div id="openings"></div><div class="opening-study"><h4 id="study-title">Выбери дебют</h4><p id="study-idea">Здесь появится объяснение идеи и планов обеих сторон.</p><p class="study-progress" id="study-progress">Ходы: 0 / 0</p><div class="study-controls"><button class="secondary-btn" id="study-reset"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3"/></svg><span>Сначала</span></button><button class="primary-btn" id="study-next"><span>Следующий ход</span><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/><path d="M9 12h11"/></svg></button></div></div></div></aside></main></section>
<footer class="footer"><span>ШАХМАТЫ ЧИНГИСХАНА</span><span>Версия 0.3 · Учись играть</span></footer>`;

const $ = s => document.querySelector(s), boardEl = $('#board');
function start(nextMode) {
  window.clearTimeout(botTimer); botThinking = false;
  mode = nextMode; chess.reset(); selected = null; legal = []; flipped = false; activeOpening = null; practiceIndex = 0; botThinking = false; botEnabled = true;
  $('#home-screen').classList.add('hidden'); $('#game-screen').classList.remove('hidden');
  $('#game-title').textContent = mode === 'classic' ? 'Классическая партия' : 'Мемная партия';
  $('#game-sub').textContent = botEnabled ? 'ПАРТИЯ ПРОТИВ БОТА · 500 ELO' : 'ЛОКАЛЬНАЯ ИГРА · 2 ИГРОКА';
  $('#opponent').innerHTML = botEnabled ? '<span>Бот · 500 Elo</span>' : '<span>2 игрока</span>';
  $('#mode-label').textContent = mode === 'classic' ? 'Классика' : 'Мемные шахматы';
  $('#side-title').textContent = mode === 'classic' ? 'Шахматная школа' : 'Мемные дебюты';
  $('#side-note').textContent = mode === 'classic' ? 'Выбери дебют, изучи план и попробуй повторить последовательность ходов.' : 'Здесь собраны необычные и шуточные дебюты. Изучай их по шагам.';
  $('#opening-section').classList.remove('hidden');
  renderOpenings(); renderBoard(); updateStudy();
}
function home() { window.clearTimeout(botTimer); botThinking = false; $('#game-screen').classList.add('hidden'); $('#home-screen').classList.remove('hidden'); }
function renderBoard() {
  boardEl.innerHTML = '';
  const files = 'abcdefgh', ranks = '87654321';
  const rr = flipped ? [...ranks].reverse() : [...ranks], ff = flipped ? [...files].reverse() : [...files];
  for (const rank of rr) for (const file of ff) {
    const sq = file + rank, p = chess.get(sq), el = document.createElement('button');
    el.className = 'square ' + ((files.indexOf(file) + Number(rank)) % 2 === 0 ? 'light' : 'dark');
    el.dataset.file = file; el.dataset.rank = rank;
    el.setAttribute('aria-label', (p ? (p.color === 'w' ? 'Белая ' : 'Чёрная ') + ({k:'король',q:'ферзь',r:'ладья',b:'слон',n:'конь',p:'пешка'}[p.type]) : 'Пустая клетка') + ' ' + file + rank);
    if (p) el.innerHTML = pieceSvg(p.type,p.color);
    if (ff.indexOf(file) === 0) { const coord = document.createElement('span'); coord.className = 'coord-rank'; coord.textContent = rank; el.append(coord); }
    if (rr.indexOf(rank) === rr.length - 1) { const coord = document.createElement('span'); coord.className = 'coord-file'; coord.textContent = file; el.append(coord); }
    if (selected === sq) el.classList.add('selected');
    const move = legal.find(m => m.to === sq);
    if (move) el.classList.add('legal');
    if (move && move.captured) el.classList.add('capture');
    el.addEventListener('click', () => tap(sq)); boardEl.append(el);
  }
  $('#turn').textContent = chess.turn() === 'w' ? 'Ход белых' : 'Ход чёрных';
  document.querySelector('#bot-player')?.classList.toggle('active-turn', chess.turn()==='b' && botEnabled);
  document.querySelector('#human-player')?.classList.toggle('active-turn', chess.turn()==='w' || !botEnabled);
  $('#move-count').textContent = chess.history().length;
  const state = chess.isCheckmate() ? 'Мат' : chess.isDraw() ? 'Ничья' : chess.isCheck() ? 'Шах' : 'В игре';
  $('#game-state').textContent = state;
  $('#status').textContent = chess.isCheckmate() ? (chess.turn()==='w' ? 'Мат. Победил бот.' : 'Мат. Ты победил!') : chess.isDraw() ? 'Ничья. Партия окончена.' : chess.isCheck() ? 'Шах! Защити короля.' : botThinking ? 'Бот 500 Elo думает…' : botEnabled ? (chess.turn()==='w' ? 'Твой ход. Бот играет чёрными.' : 'Ход бота.') : 'Выбери фигуру, затем клетку для хода.';
}
function tap(sq) {
  if (botThinking || (botEnabled && chess.turn() !== 'w') || chess.isGameOver()) return;
  if (selected && legal.some(m => m.to === sq)) {
    try { chess.move({from:selected,to:sq,promotion:'q'}); } catch {}
    selected = null; legal = []; renderBoard(); if (botEnabled && !chess.isGameOver()) playBot(); return;
  }
  const p = chess.get(sq);
  if (p && p.color === chess.turn()) { selected = sq; legal = chess.moves({square:sq,verbose:true}); }
  else { selected = null; legal = []; }
  renderBoard();
}
function renderOpenings() {
  const list = openings.filter(o => mode === 'classic' ? o.tag !== 'МЕМ' : o.tag === 'МЕМ');
  $('#openings').innerHTML = list.map(o => '<button class="opening" data-opening="' + openings.indexOf(o) + '"><span><b>' + o.name + '</b><small>' + o.desc + '</small></span><i>' + o.tag + '</i></button>').join('');
  document.querySelectorAll('[data-opening]').forEach(b => b.onclick = () => selectOpening(Number(b.dataset.opening)));
}
function selectOpening(index) {
  window.clearTimeout(botTimer); botThinking = false; botEnabled = false;
  $('#game-sub').textContent = 'ИЗУЧЕНИЕ ДЕБЮТА · РЕЖИМ ПРАКТИКИ';
  $('#opponent').innerHTML = '<span>2 игрока</span>';
  activeOpening = openings[index]; practiceIndex = 0; chess.reset(); selected = null; legal = [];
  $('#study-title').textContent = activeOpening.name; $('#study-idea').textContent = activeOpening.idea;
  renderBoard(); updateStudy();
}
function updateStudy() {
  if (!activeOpening) { $('#study-progress').textContent = 'Ходы: 0 / 0'; $('#study-next').disabled = true; return; }
  const shown = activeOpening.moves.slice(0, practiceIndex);
  $('#study-progress').textContent = 'Ходы: ' + practiceIndex + ' / ' + activeOpening.moves.length + (shown.length ? ' · ' + shown.join(' ') : '');
  $('#study-next').disabled = practiceIndex >= activeOpening.moves.length;
  $('#study-next').innerHTML = practiceIndex >= activeOpening.moves.length ? '<span>Дебют пройден</span><span aria-hidden="true">✓</span>' : '<span>Следующий ход</span><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
}
function resetStudy() { if (!activeOpening) return; chess.reset(); practiceIndex = 0; selected = null; legal = []; renderBoard(); updateStudy(); }
function nextStudyMove() {
  if (!activeOpening || practiceIndex >= activeOpening.moves.length) return;
  try { chess.move(activeOpening.moves[practiceIndex]); practiceIndex++; }
  catch (e) { $('#status').textContent = 'Не удалось воспроизвести ход: ' + activeOpening.moves[practiceIndex]; return; }
  selected = null; legal = []; renderBoard(); updateStudy();
}
document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => start(b.dataset.mode)));
$('#back').onclick = home; $('#home-btn').onclick = home;
$('#reset').onclick = () => { window.clearTimeout(botTimer); botThinking = false; chess.reset(); selected = null; legal = []; activeOpening = null; practiceIndex = 0; renderBoard(); updateStudy(); };
$('#undo').onclick = () => { if (botThinking) return; if (chess.undo()) { if (botEnabled && chess.turn()==='b' && chess.history().length) chess.undo(); if (activeOpening && practiceIndex > 0) practiceIndex--; selected = null; legal = []; renderBoard(); updateStudy(); } };
$('#flip').onclick = () => { flipped = !flipped; renderBoard(); };
$('#opponent').onclick = () => { window.clearTimeout(botTimer); botThinking = false; botEnabled = !botEnabled; chess.reset(); selected = null; legal = []; activeOpening = null; practiceIndex = 0; $('#game-sub').textContent = botEnabled ? 'ПАРТИЯ ПРОТИВ БОТА · 500 ELO' : 'ЛОКАЛЬНАЯ ИГРА · 2 ИГРОКА'; $('#opponent').innerHTML = botEnabled ? '<span>Бот · 500 Elo</span>' : '<span>2 игрока</span>'; renderBoard(); updateStudy(); };
$('#study-reset').onclick = resetStudy; $('#study-next').onclick = nextStudyMove;
