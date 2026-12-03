// ---------- Утилиты ----------
const $ = (id) => document.getElementById(id);
const api = (url, opts = {}) =>
  fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Ошибка сервера');
    return data;
  });

// ---------- Состояние ----------
const state = {
  roomId: null,
  adminToken: null,
  participantToken: null,
  room: null,
  isAdmin: false,
};

function showScreen(id) {
  ['screen-home', 'screen-create', 'screen-room'].forEach((s) => {
    $(s).classList.add('hidden');
  });
  $(id).classList.remove('hidden');
}

function showWarn(el, msg) {
  if (!el) return;
  el.textContent = msg || '';
}

// ---------- Главная ----------
$('go-create').onclick = () => showScreen('screen-create');
$('create-back').onclick = () => showScreen('screen-home');

$('go-join').onclick = () => {
  $('join-form').classList.toggle('hidden');
};

$('join-submit').onclick = () => {
  const raw = $('join-input').value.trim();
  if (!raw) return;
  let roomId = raw;
  try {
    const u = new URL(raw);
    const parts = u.pathname.split('/').filter(Boolean);
    roomId = parts[parts.length - 1];
  } catch (_) {}
  if (!roomId) return;
  loadRoom(roomId);
};

// ---------- Создание комнаты ----------
$('create-submit').onclick = async () => {
  const name = $('create-name').value.trim();
  const description = $('create-desc').value.trim();
  if (!name) {
    showWarn($('create-warn'), 'Введите название команды');
    return;
  }
  try {
    const res = await api('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    });
    state.adminToken = res.adminToken;
    localStorage.setItem('santa_admin_' + res.roomId, res.adminToken);
    loadRoom(res.roomId, true);
  } catch (e) {
    showWarn($('create-warn'), e.message);
  }
};

// ---------- Загрузка комнаты ----------
async function loadRoom(roomId, isAdminFlow = false) {
  try {
    const room = await api('/api/rooms/' + roomId);
    state.roomId = roomId;
    state.room = room;
    
    // Проверяем, админ ли это
    state.isAdmin = isAdminFlow || !!localStorage.getItem('santa_admin_' + roomId);
    if (state.isAdmin) state.adminToken = localStorage.getItem('santa_admin_' + roomId);
    
    state.participantToken = localStorage.getItem('santa_participant_' + roomId) || null;

    showScreen('screen-room');
    renderRoom();
  } catch (e) {
    alert('Не удалось загрузить комнату: ' + e.message);
    showScreen('screen-home');
  }
}

// ---------- Рендер комнаты ----------
function renderRoom() {
  const r = state.room;
  $('room-title').textContent = r.name;
  $('room-desc').textContent = r.description || '';

  $('public-count').textContent = r.participants.length;
  renderList($('public-list'), r.participants, false);
  $('public-participants').classList.toggle('hidden', r.drawn);

  const isAdmin = state.isAdmin;
  $('admin-panel').classList.toggle('hidden', !isAdmin);
  
  if (isAdmin) {
    $('admin-view').classList.remove('hidden');
    $('participant-view').classList.add('hidden');
    renderAdmin();
  } else {
    // Если это обычный участник — показываем ТОЛЬКО форму входа/результат
    $('admin-view').classList.add('hidden');
    $('participant-view').classList.remove('hidden');
    // Скрываем табы вообще, чтобы не путать
    document.querySelector('.tabs').style.display = 'none';
    renderParticipant();
  }
}

function renderList(el, list, withDelete) {
  if (!list.length) {
    el.innerHTML = '<div class="muted">Пока никого нет</div>';
    return;
  }
  el.innerHTML = list
    .map(
      (p) => `
      <div class="participant" data-id="${p.id}" style="align-items: flex-start;">
        <div style="flex:1">
          <div style="font-weight: 600;">${escapeHtml(p.name)}</div>
          ${p.description ? `<div style="font-size: 0.85rem; color: #666; margin-top: 2px;">${escapeHtml(p.description)}</div>` : ''}
        </div>
        ${withDelete ? `<button data-del="${p.id}">✕</button>` : ''}
      </div>`
    )
    .join('');

  if (withDelete) {
    el.querySelectorAll('[data-del]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/api/rooms/${state.roomId}/participants/${btn.dataset.del}`, {
            method: 'DELETE',
            body: JSON.stringify({ adminToken: state.adminToken }),
          });
          await reloadRoom();
        } catch (e) {
          showWarn($('admin-warn'), e.message);
        }
      };
    });
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Админ-вкладка ----------
function renderAdmin() {
  const base = location.origin;
  const invite = `${base}/room/${state.roomId}`;
  $('invite-link').textContent = invite;

  const myToken = localStorage.getItem('santa_participant_' + state.roomId);
  if (myToken) {
    $('admin-personal-link').textContent = `${base}/me/${myToken}`;
  } else {
    $('admin-personal-link').textContent = 'Вы ещё не присоединились как участник. Впишите себя в списке ниже или через вкладку.';
  }

  $('admin-count').textContent = state.room.participants.length;
  renderList($('admin-participants'), state.room.participants, true);

  $('admin-add-btn').onclick = async () => {
    const name = $('admin-add-name').value.trim();
    if (!name) return;
    try {
      await api(`/api/rooms/${state.roomId}/participants`, {
        method: 'POST',
        body: JSON.stringify({ name, description: '' }),
      });
      $('admin-add-name').value = '';
      await reloadRoom();
    } catch (e) {
      showWarn($('admin-warn'), e.message);
    }
  };

  const drawBtn = $('draw-btn');
  drawBtn.disabled = state.room.drawn || state.room.participants.length < 2;
  drawBtn.onclick = async () => {
    if (!confirm('Провести жеребьёвку? После этого изменить список будет нельзя.')) return;
    try {
      await api(`/api/rooms/${state.roomId}/draw`, {
        method: 'POST',
        body: JSON.stringify({ adminToken: state.adminToken }),
      });
      await reloadRoom();
      alert('Жеребьёвка проведена!');
    } catch (e) {
      showWarn($('admin-warn'), e.message);
    }
  };
}

// ---------- Вкладка участника ----------
function renderParticipant() {
  const token = state.participantToken;
  if (!token) {
    $('join-name').parentElement.classList.remove('hidden');
    $('join-desc').parentElement.classList.remove('hidden');
    $('my-result').classList.add('hidden');
    $('join-participant-btn').onclick = joinAsParticipant;
    return;
  }
  $('join-name').parentElement.classList.add('hidden');
  $('join-desc').parentElement.classList.add('hidden');
  $('join-participant-btn').classList.add('hidden');
  loadMyResult(token);
}

async function joinAsParticipant() {
  const name = $('join-name').value.trim();
  const description = $('join-desc').value.trim();
  
  if (!name) {
    showWarn($('join-warn'), 'Введите имя');
    return;
  }
  try {
    const res = await api(`/api/rooms/${state.roomId}/participants`, {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    });
    state.participantToken = res.token;
    localStorage.setItem('santa_participant_' + state.roomId, res.token);
    showWarn($('join-warn'), '');
    await reloadRoom();
  } catch (e) {
    showWarn($('join-warn'), e.message);
  }
}

async function loadMyResult(token) {
  try {
    const data = await api('/api/participants/' + token);
    if (!data.drawn) {
      $('my-result').classList.add('hidden');
      $('join-warn').textContent = 'Вы в списке. Ждём, когда организатор проведёт жеребьёвку.';
      $('join-participant-btn').classList.add('hidden');
      return;
    }
    $('my-result').classList.remove('hidden');
    $('join-warn').textContent = '';
    $('my-receiver').textContent = data.receiver || '—';
    
    // Выводим пожелания подопечного
    if (data.receiverDescription) {
      $('my-receiver-desc').innerHTML = `<strong>Пожелания:</strong> ${escapeHtml(data.receiverDescription)}`;
      $('my-receiver-desc').classList.remove('hidden');
    } else {
      $('my-receiver-desc').innerHTML = `<em>Пожелания не указаны</em>`;
      $('my-receiver-desc').classList.remove('hidden');
    }
  } catch (e) {
    $('join-warn').textContent = e.message;
  }
}

// ---------- Обновление ----------
async function reloadRoom() {
  const room = await api('/api/rooms/' + state.roomId);
  state.room = room;
  renderRoom();
}

// ---------- Копирование ----------
$('copy-invite').onclick = () => copyText($('invite-link').textContent);
$('copy-admin-personal').onclick = () => {
  const t = $('admin-personal-link').textContent;
  if (t.includes('http')) copyText(t);
};
function copyText(text) {
  navigator.clipboard.writeText(text).then(() => alert('Скопировано: ' + text));
}

$('room-back').onclick = () => {
  location.href = '/';
};

// ---------- Автозагрузка по URL ----------
(function init() {
  const path = location.pathname;
  const roomMatch = path.match(/^\/room\/([\w-]+)$/);
  if (roomMatch) {
    loadRoom(roomMatch[1]);
    return;
  }
  const meMatch = path.match(/^\/me\/([\w-]+)$/);
  if (meMatch) {
    const token = meMatch[1];
    localStorage.setItem('santa_me_token', token);
    // Чтобы найти комнату, запрашиваем данные участника (сервер вернет инфу)
    fetch('/api/participants/' + token)
      .then((r) => r.json())
      .then((data) => {
        if (data && data.participant) {
          // Перенаправляем на главную с токеном
          window.location.href = '/'; 
        }
      })
      .catch(() => {
        window.location.href = '/';
      });
  }
})();
