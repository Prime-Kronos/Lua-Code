import { Chess } from 'chess.js';
import './style.css';

const chess = new Chess();
const glyph = {wk:'♔',wq:'♕',wr:'♖',wb:'♗',wn:'♘',wp:'♙',bk:'♚',bq:'♛',br:'♜',bb:'♝',bn:'♞',bp:'♟'};
let selected = null, legal = [];
let mode = 'classic';
const openings = [
  {name:'Bongcloud',line:'1. e4 e5 2. Ke2',fen:null,kind:'Meme'},
  {name:'Halloween Gambit',line:'1. e4 e5 2. Nf3 Nc6 3. Nc3 Nf6 4. Nxe5',fen:null,kind:'Gambit'},
  {name:'ICBM Gambit',line:'Тактическая ловушка с жертвой коня',fen:null,kind:'Meme'},
  {name:'The Cow',line:'Необычная схема развития фигур',fen:null,kind:'Meme'},
  {name:'Sodium Attack',line:'1. Na3',fen:null,kind:'Meme'}
];
const app = document.querySelector('#app');
app.innerHTML = `
<header><div class="brand"><div class="mark">♞</div><div><h1>Шахматы Чингисхана</h1><p>CLASSIC CHESS · MEME OPENINGS</p></div></div><button class="ghost" id="profile">Гость</button></header>
<nav class="tabs"><button class="tab active" data-mode="classic">Классика</button><button class="tab" data-mode="meme">Мемные шахматы</button></nav>
<main class="grid"><section class="game panel"><div class="section-head"><div><small>ПАРТИЯ</small><h2 id="game-title">Классическая игра</h2></div><span class="turn" id="turn">Ход белых</span></div><div id="board" class="board"></div><div class="files">a　b　c　d　e　f　g　h</div><div class="controls"><button class="primary" id="reset">Новая партия</button><button id="undo">Отменить ход</button><button id="flip">Перевернуть</button></div><p class="status" id="status">Выберите фигуру, затем клетку для хода.</p></section>
<aside class="panel side"><div class="section-head"><div><small>ИГРОВЫЕ РЕЖИМЫ</small><h2>Выбери формат</h2></div></div><div class="mode-box"><b>♟ Классика</b><p>Стандартные правила FIDE. Игра вдвоём на одном устройстве.</p></div><div class="mode-box"><b>😂 Мемные шахматы</b><p>Необычные дебюты, авторские сценарии и онлайн-матчи.</p></div><div class="section-head catalog-head"><div><small>КОЛЛЕКЦИЯ</small><h2>Мемные дебюты</h2></div></div><div id="openings"></div><div class="online"><b>🌐 Онлайн 1 на 1</b><p>Комнаты и синхронизация ходов будут подключены к серверу.</p><button id="online" disabled>Скоро</button></div></aside></main>
<footer>Шахматы Чингисхана <span>Версия 0.1 · разработка</span></footer>`;

const boardEl = document.querySelector('#board');
let flipped = false;
function renderBoard(){
  boardEl.innerHTML='';
  const files='abcdefgh', ranks='87654321';
  const orderRanks=flipped?[...ranks].reverse():[...ranks], orderFiles=flipped?[...files].reverse():[...files];
  for(const rank of orderRanks) for(const file of orderFiles){
    const sq=file+rank, piece=chess.get(sq), el=document.createElement('button');
    el.className='square '+(((files.indexOf(file)+Number(rank))%2===0)?'light':'dark');
    el.dataset.square=sq;
    if(piece) el.innerHTML='<span class="'+piece.color+'">'+glyph[piece.color+piece.type]+'</span>';
    if(selected===sq) el.classList.add('selected');
    if(legal.some(m=>m.to===sq)) el.classList.add('legal');
    el.addEventListener('click',()=>tap(sq));
    boardEl.append(el);
  }
  document.querySelector('#turn').textContent=chess.turn()==='w'?'Ход белых':'Ход чёрных';
  document.querySelector('#status').textContent=chess.isCheckmate()?'Мат! Партия окончена':chess.isDraw()?'Ничья':chess.isCheck()?'Шах!':'Выберите фигуру, затем клетку для хода.';
}
function tap(sq){
  if(selected && legal.some(m=>m.to===sq)){
    try{chess.move({from:selected,to:sq,promotion:'q'});}catch{}
    selected=null;legal=[];renderBoard();return;
  }
  const p=chess.get(sq);
  if(p && p.color===chess.turn()){selected=sq;legal=chess.moves({square:sq,verbose:true});}
  else{selected=null;legal=[];}
  renderBoard();
}
function renderOpenings(){
 document.querySelector('#openings').innerHTML=openings.map(o=>`<button class="opening"><span><b>${o.name}</b><small>${o.line}</small></span><i>${o.kind}</i></button>`).join('');
}
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{
 mode=b.dataset.mode;document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));
 document.querySelector('#game-title').textContent=mode==='classic'?'Классическая игра':'Мемная партия';
 document.querySelector('#status').textContent=mode==='meme'?'Выбери дебют в каталоге или начни партию.':'Стандартные шахматные правила.';
}));
document.querySelector('#reset').onclick=()=>{chess.reset();selected=null;legal=[];renderBoard();};
document.querySelector('#undo').onclick=()=>{chess.undo();selected=null;legal=[];renderBoard();};
document.querySelector('#flip').onclick=()=>{flipped=!flipped;renderBoard();};
renderOpenings();renderBoard();
