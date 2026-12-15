const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
app.get('/', (req, res) => {res.sendFile(__dirname + '/index.html');
});
app.get('/app.js', (req, res) => {res.sendFile(__dirname + '/app.js');
});
app.get('/style.css', (req, res) => {res.sendFile(__dirname + '/style.css');
});
const rooms = new Map();
const rand = a => a[Math.floor(Math.random()*a.length)];
const code = () => Math.random().toString(36).slice(2,6).toUpperCase();
const roleInfo = {
 owner:{name:'業主',team:'good',icon:'👑',desc:'提出設計主題與需求。你的任務是找出破壞作品的人。'},
 designer:{name:'設計師',team:'good',icon:'✏️',desc:'讓產品更完整、更符合主題。與好人一起找出雷包。'},
 engineer:{name:'工程師',team:'good',icon:'🛠️',desc:'檢查結構與可行性，協助團隊找出不合理的設計。'},
 material:{name:'材料師',team:'good',icon:'🧱',desc:'熟悉材料與加工，從細節辨認可疑提案。'},
 seer:{name:'主管／預言家',team:'good',icon:'🔍',desc:'每晚可以查驗一名玩家的陣營。'},
 boss:{name:'BOSS／獵人',team:'good',icon:'🎯',desc:'被狼人淘汰或投票出局時，可以帶走一名玩家。'},
 wolf:{name:'雷包／狼人',team:'wolf',icon:'🌋',desc:'夜晚與狼人同伴選擇一名玩家淘汰。白天偽裝成好人。'}
};
function roleSet(n){
 const base={5:['owner','designer','engineer','seer','wolf'],6:['owner','designer','engineer','seer','boss','wolf'],7:['owner','designer','engineer','material','seer','boss','wolf'],8:['owner','designer','engineer','material','seer','boss','wolf','wolf']};
 return base[n]||base[6];
}
function pub(room){return {code:room.code,hostId:room.hostId,status:room.status,phase:room.phase,round:room.round,players:[...room.players.values()].map(p=>({id:p.id,name:p.name,ready:p.ready,alive:p.alive,isHost:p.id===room.hostId})),log:room.log.slice(-8),nightTarget:room.nightTarget,dayVictim:room.dayVictim,votes:Object.keys(room.votes||{}).length};}
function sendRoom(room){io.to(room.code).emit('room:update',pub(room));for(const p of room.players.values()){io.to(p.id).emit('private:update',{role:p.role?roleInfo[p.role]:null,alive:p.alive,team:p.role?roleInfo[p.role].team:null,pack:p.role==='wolf'?[...room.players.values()].filter(x=>x.role==='wolf').map(x=>({id:x.id,name:x.name})):[],notice:p.notice||null});p.notice=null;}}
function note(room,msg){room.log.push(msg);if(room.log.length>30)room.log.shift();}
function finish(room,winner,reason){room.status='ended';room.phase='ended';room.winner=winner;room.endReason=reason;note(room,reason);sendRoom(room);io.to(room.code).emit('game:ended',{winner,reason,players:[...room.players.values()].map(p=>({name:p.name,role:roleInfo[p.role].name,team:roleInfo[p.role].team,alive:p.alive}))});}
function checkWin(room){const alive=[...room.players.values()].filter(p=>p.alive),wolves=alive.filter(p=>p.role==='wolf').length,good=alive.length-wolves;if(!wolves){finish(room,'good','所有雷包都已被找出，設計團隊成功完成任務！');return true;}if(wolves>=good){finish(room,'wolf','雷包取得人數優勢，設計任務遭到破壞！');return true;}return false;}
function kill(room,p,why){if(!p||!p.alive)return false;p.alive=false;room.lastKilled=p.id;note(room,`${p.name} ${why}，真實身分是「${roleInfo[p.role].name}」。`);return true;}
function startGame(room){const ps=[...room.players.values()],rs=roleSet(ps.length).sort(()=>Math.random()-.5);ps.forEach((p,i)=>{p.role=rs[i];p.alive=true;p.ready=true;p.notice=null;});room.status='playing';room.phase='night';room.round=1;room.votes={};room.nightVotes={};room.seerDone=false;room.dayVictim=null;room.hunterPending=null;note(room,'夜幕降臨，請所有玩家閉上眼睛。');sendRoom(room);io.to(room.code).emit('phase:night');}
io.on('connection',socket=>{
 socket.on('room:create',({name},cb)=>{name=String(name||'玩家').trim().slice(0,16)||'玩家';let c;do{c=code()}while(rooms.has(c));const r={code:c,hostId:socket.id,status:'lobby',phase:'lobby',round:0,players:new Map(),log:['歡迎來到 PUPU 設計工作室！'],votes:{},nightVotes:{}};r.players.set(socket.id,{id:socket.id,name,ready:true,alive:true});rooms.set(c,r);socket.join(c);cb?.({ok:true,code:c});sendRoom(r);});
 socket.on('room:join',({code:c,name},cb)=>{c=String(c||'').toUpperCase().trim();const r=rooms.get(c);if(!r)return cb?.({ok:false,error:'找不到這個房間，請確認房間代碼。'});if(r.status!=='lobby')return cb?.({ok:false,error:'遊戲已經開始，無法加入。'});if(r.players.size>=8)return cb?.({ok:false,error:'房間已滿，最多 8 人。'});name=String(name||'玩家').trim().slice(0,16)||'玩家';if([...r.players.values()].some(p=>p.name===name))name+='_'+Math.floor(Math.random()*90+10);r.players.set(socket.id,{id:socket.id,name,ready:false,alive:true});socket.join(c);cb?.({ok:true,code:c});note(r,`${name} 加入了工作室。`);sendRoom(r);});
 socket.on('player:ready',()=>{const r=findRoom(socket.id);if(!r)return;const p=r.players.get(socket.id);if(p)p.ready=!p.ready;sendRoom(r);});
 socket.on('game:start',()=>{const r=findRoom(socket.id);if(!r||r.hostId!==socket.id||r.status!=='lobby')return;if(r.players.size<5){socket.emit('toast','至少需要 5 位玩家才能開始。');return;}if([...r.players.values()].some(p=>!p.ready)){socket.emit('toast','請等待所有玩家準備完成。');return;}startGame(r);});
 socket.on('host:day',()=>{const r=findRoom(socket.id);if(!r||r.hostId!==socket.id||r.status!=='playing'||r.phase!=='night')return;const alive=[...r.players.values()].filter(p=>p.alive);let victim=r.nightTarget? r.players.get(r.nightTarget):null;if(victim&&victim.alive)kill(r,victim,'在夜晚遭到淘汰');r.dayVictim=victim?.id||null;r.phase='day';r.votes={};r.hunterPending=(victim&&victim.role==='boss')?victim.id:null;note(r,'天亮了！存活玩家開始討論，找出可疑的設計雷包。');sendRoom(r);io.to(r.code).emit('phase:day',{victim:victim?{name:victim.name,role:roleInfo[victim.role].name}:null});if(!checkWin(r)&&r.hunterPending){io.to(r.hunterPending).emit('hunter:turn',{targets:alive.filter(p=>p.id!==r.hunterPending).map(p=>({id:p.id,name:p.name}))});}});
 socket.on('night:kill',({target},cb)=>{const r=findRoom(socket.id),p=r?.players.get(socket.id),t=r?.players.get(target);if(!r||r.phase!=='night'||!p?.alive||p.role!=='wolf'||!t?.alive||t.role==='wolf')return cb?.({ok:false,error:'無法選擇這位玩家。'});r.nightVotes[socket.id]=target;const wolves=[...r.players.values()].filter(x=>x.alive&&x.role==='wolf');if(wolves.every(w=>r.nightVotes[w.id])){const counts={};wolves.forEach(w=>counts[r.nightVotes[w.id]]=(counts[r.nightVotes[w.id]]||0)+1);r.nightTarget=Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0];note(r,'狼人已完成秘密選擇。');}cb?.({ok:true});});
 socket.on('seer:check',({target},cb)=>{const r=findRoom(socket.id),p=r?.players.get(socket.id),t=r?.players.get(target);if(!r||r.phase!=='night'||!p?.alive||p.role!=='seer'||!t?.alive||p.id===target||p.seerUsed)return cb?.({ok:false,error:'目前無法使用查驗。'});p.seerUsed=true;p.notice=`查驗結果：${t.name} 是${roleInfo[t.role].team==='wolf'?'狼人':'好人'}陣營。`;io.to(p.id).emit('private:update',{role:roleInfo[p.role],alive:p.alive,team:'good',notice:p.notice});cb?.({ok:true});});
 socket.on('vote:cast',({target},cb)=>{const r=findRoom(socket.id),p=r?.players.get(socket.id),t=r?.players.get(target);if(!r||r.phase!=='day'||!p?.alive||!t?.alive||p.id===target)return cb?.({ok:false,error:'無法投給這位玩家。'});r.votes[p.id]=target;const alive=[...r.players.values()].filter(x=>x.alive);sendRoom(r);if(alive.every(x=>r.votes[x.id])){const counts={};Object.values(r.votes).forEach(id=>counts[id]=(counts[id]||0)+1);const max=Math.max(...Object.values(counts));const winners=Object.keys(counts).filter(id=>counts[id]===max);if(winners.length===1){const out=r.players.get(winners[0]);kill(r,out,'在白天投票中遭到淘汰');r.hunterPending=out.role==='boss'?out.id:null;io.to(r.code).emit('vote:result',{name:out.name,role:roleInfo[out.role].name,tie:false});if(!checkWin(r)&&r.hunterPending){io.to(r.hunterPending).emit('hunter:turn',{targets:[...r.players.values()].filter(x=>x.alive).map(x=>({id:x.id,name:x.name}))});}}else{note(r,'投票平手，這一輪沒有人出局。');io.to(r.code).emit('vote:result',{tie:true});}sendRoom(r);}cb?.({ok:true});});
 socket.on('hunter:shoot',({target},cb)=>{const r=findRoom(socket.id),p=r?.players.get(socket.id),t=r?.players.get(target);if(!r||r.hunterPending!==socket.id||!t?.alive||t.id===socket.id)return cb?.({ok:false,error:'無法使用技能。'});kill(r,t,'被 BOSS 帶走');r.hunterPending=null;note(r,`${p.name} 使用了 BOSS 技能！`);sendRoom(r);checkWin(r);cb?.({ok:true});});
 socket.on('host:next',()=>{const r=findRoom(socket.id);if(!r||r.hostId!==socket.id||r.status!=='playing'||r.phase!=='day'||r.hunterPending)return;r.round++;r.phase='night';r.nightTarget=null;r.nightVotes={};r.votes={};for(const p of r.players.values())p.seerUsed=false;note(r,`第 ${r.round} 回合開始，夜幕降臨。`);sendRoom(r);io.to(r.code).emit('phase:night');});
 socket.on('disconnect',()=>{const r=findRoom(socket.id);if(!r)return;r.players.delete(socket.id);if(!r.players.size){rooms.delete(r.code);return;}if(r.hostId===socket.id)r.hostId=r.players.keys().next().value;note(r,'有玩家離開房間。');if(r.status==='playing'&&r.phase!=='ended')checkWin(r);sendRoom(r);});
});
function findRoom(id){for(const r of rooms.values())if(r.players.has(id))return r;return null;}
server.listen(PORT,()=>console.log(`Design Werewolf running on http://localhost:${PORT}`));
