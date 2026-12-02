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

// ---------- Переключение экранов ----------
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
  // поддерживаем и полную ссылку, и просто ID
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
    state.isAdmin =
      isAdminFlow || !!localStorage.getItem('santa_admin_' + roomId);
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

  // Общий список
  $('public-count').textContent = r.participants.length;
  renderList($('public-list'), r.participants, false);

  // Админ-панель
  $('admin-panel').classList.toggle('hidden', !state.isAdmin);
  if (state.isAdmin) renderAdmin();
  else renderParticipant();

  // После жеребьёвки скрываем общий список (чтобы никто не видел пары)
  $('public-participants').classList.toggle('hidden', r.drawn);
}

function renderList(el, list, withDelete) {
  if (!list.length) {
    el.innerHTML = '<div class="muted">Пока никого нет</div>';
    return;
  }
  el.innerHTML = list
    .map(
      (p) => `
      <div class="participant" data-id="${p.id}">
        <span>${escapeHtml(p.name)}</span>
        ${
          withDelete
            ? `<button data-del="${p.id}">✕</button>`
            : ''
        }
      </div>`
    )
    .join('');

  if (withDelete) {
    el.querySelectorAll('[data-del]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(
            `/api/rooms/${state.roomId}/participants/${btn.dataset.del}`,
            { method: 'DELETE', body: JSON.stringify({ adminToken: state.adminToken }) }
          );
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
    $('admin-personal-link').textContent =
      'Вы ещё не присоединились как участник. Перейдите на вкладку «Я участник».';
  }

  $('admin-count').textContent = state.room.participants.length;
  renderList($('admin-participants'), state.room.participants, true);

  // Поле добавления
  $('admin-add-btn').onclick = async () => {
    const name = $('admin-add-name').value.trim();
    if (!name) return;
    try {
      await api(`/api/rooms/${state.roomId}/participants`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      $('admin-add-name').value = '';
      await reloadRoom();
    } catch (e) {
      showWarn($('admin-warn'), e.message);
    }
  };

  // Жеребьёвка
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
      alert('Жеребьёвка проведена! Теперь каждый участник видит только своего подопечного по личной ссылке.');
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
    $('my-result').classList.add('hidden');
    $('join-participant-btn').onclick = joinAsParticipant;
    return;
  }

  // Участник уже есть — показываем результат
  $('join-name').parentElement.classList.add('hidden');
  loadMyResult(token);
}

async function joinAsParticipant() {
  const name = $('join-name').value.trim();
  if (!name) {
    showWarn($('join-warn'), 'Введите имя');
    return;
  }
  try {
    const res = await api(`/api/rooms/${state.roomId}/participants`, {
      method: 'POST',
      body: JSON.stringify({ name }),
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
      $('join-warn').textContent =
        'Вы в списке. Ждём, когда организатор проведёт жеребьёвку.';
      return;
    }
    $('my-result').classList.remove('hidden');
    $('my-receiver').textContent = data.receiver || '—';
  } catch (e) {
    $('join-warn').textContent = e.message;
  }
}

// ---------- Обновление комнаты ----------
async function reloadRoom() {
  const room = await api('/api/rooms/' + state.roomId);
  state.room = room;
  renderRoom();
}

// ---------- Вкладки ----------
$('tab-admin').onclick = () => {
  $('tab-admin').classList.add('active');
  $('tab-participant').classList.remove('active');
  $('admin-view').classList.remove('hidden');
  $('participant-view').classList.add('hidden');
};
$('tab-participant').onclick = () => {
  $('tab-participant').classList.add('active');
  $('tab-admin').classList.remove('active');
  $('participant-view').classList.remove('hidden');
  $('admin-view').classList.add('hidden');
  renderParticipant();
};

// ---------- Копирование ----------
$('copy-invite').onclick = () => copyText($('invite-link').textContent);
$('copy-admin-personal').onclick = () => {
  const t = $('admin-personal-link').textContent;
  if (t.includes('http')) copyText(t);
};
function copyText(text) {
  navigator.clipboard.writeText(text).then(() => alert('Скопировано: ' + text));
}

// ---------- Назад ----------
$('room-back').onclick = () => {
  location.href = '/';
};

// ---------- Автозагрузка по URL ----------
(function init() {
  const path = location.pathname;
  // /room/:id — общая комната
  const roomMatch = path.match(/^\/room\/([\w-]+)$/);
  if (roomMatch) {
    loadRoom(roomMatch[1]);
    return;
  }
  // /me/:token — персональная ссылка участника
  const meMatch = path.match(/^\/me\/([\w-]+)$/);
  if (meMatch) {
    const token = meMatch[1];
    // Сохраняем токен из личной ссылки в localStorage
    // и определяем ID комнаты (для этого нужен запрос к API)
    localStorage.setItem('santa_me_token', token);
    
    // Делаем запрос, чтобы узнать ID комнаты по токену участника
    fetch('/api/participants/' + token)
      .then((r) => r.json())
      .then((data) => {
        if (data && data.participant) {
          // Если API вернуло имя комнаты, но нам нужен ID.
          // В текущем API нет room_id, поэтому мы попробуем найти комнату
          // по URL или просто перенаправим на главную с токеном.
          // В нашем случае достаточно сохранить токен.
          window.location.href = '/'; // Перенаправляем на главную для входа
        }
      })
      .catch(() => {
        window.location.href = '/';
      });
  }
})();
