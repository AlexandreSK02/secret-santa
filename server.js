const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { nanoid } = require('nanoid');
const { pool, initDb } = require('./db');

const app = express();
app.set('trust proxy', 1); // 
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Хелперы ----------
async function getRoom(roomId) {
  const res = await pool.query('SELECT * FROM rooms WHERE id = $1', [roomId]);
  return res.rows[0];
}

async function getParticipants(roomId) {
  const res = await pool.query(
    'SELECT id, name, description FROM participants WHERE room_id = $1 ORDER BY id',
    [roomId]
  );
  return res.rows;
}

// ---------- Учёт уникальных посетителей ----------
app.post('/api/visit', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const ua = req.headers['user-agent'] || '';
    // Хешируем IP + User-Agent для соблюдения приватности и разделения устройств
    const visitorHash = crypto
      .createHash('sha256')
      .update(`${ip}::${ua}`)
      .digest('hex');

    const now = Date.now();
    await pool.query(
      `INSERT INTO visitors (visitor_hash, first_seen, last_seen)
       VALUES ($1, $2, $2)
       ON CONFLICT (visitor_hash) DO UPDATE SET last_seen = $2`,
      [visitorHash, now]
    );

    const countRes = await pool.query('SELECT COUNT(*)::int AS total FROM visitors');
    res.json({ uniqueVisitors: countRes.rows[0].total });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка подсчёта статистики' });
  }
});

// ---------- Обратная связь ----------
app.post('/api/feedback', async (req, res) => {
  try {
    const message = String(req.body.message || '').trim();
    const author = String(req.body.author || '').trim().slice(0, 60);

    if (!message) {
      return res.status(400).json({ error: 'Напишите текст сообщения' });
    }
    if (message.length > 2000) {
      return res.status(400).json({ error: 'Сообщение слишком длинное (макс. 2000 символов)' });
    }

    await pool.query(
      'INSERT INTO feedback (author, message, created_at) VALUES ($1, $2, $3)',
      [author, message, Date.now()]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Не удалось отправить отзыв' });
  }
});

// Просмотр всех отзывов владельцем сайта: /api/admin/feedback?key=ВАШ_КЛЮЧ
app.get('/api/admin/feedback', async (req, res) => {
  const adminKey = process.env.ADMIN_KEY || 'santa_secret_key';
  if (req.query.key !== adminKey) {
    return res.status(403).json({ error: 'Доступ запрещён' });
  }
  try {
    const result = await pool.query(
      'SELECT id, author, message, to_timestamp(created_at / 1000.0) AS date FROM feedback ORDER BY created_at DESC'
    );
    res.json({ total: result.rows.length, feedback: result.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Создание комнаты ----------
app.post('/api/rooms', async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Название команды обязательно' });
    }
    const roomId = nanoid(10);
    const adminToken = nanoid(24);
    await pool.query(
      'INSERT INTO rooms (id, name, description, admin_token, drawn, created_at) VALUES ($1, $2, $3, $4, FALSE, $5)',
      [roomId, name.trim(), (description || '').trim(), adminToken, Date.now()]
    );
    res.json({ roomId, adminToken });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Получить комнату ----------
app.get('/api/rooms/:roomId', async (req, res) => {
  try {
    const room = await getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Комната не найдена' });

    const participants = await getParticipants(room.id);
    res.json({
      id: room.id,
      name: room.name,
      description: room.description,
      drawn: room.drawn,
      participants,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Обновить название/описание ----------
app.patch('/api/rooms/:roomId', async (req, res) => {
  try {
    const room = await getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Комната не найдена' });
    if (room.admin_token !== req.body.adminToken) {
      return res.status(403).json({ error: 'Нет прав' });
    }
    if (room.drawn) {
      return res.status(400).json({ error: 'После жеребьёвки менять нельзя' });
    }
    const { name, description } = req.body;
    await pool.query(
      'UPDATE rooms SET name = $1, description = $2 WHERE id = $3',
      [(name || room.name).trim(), (description !== undefined ? description : room.description).trim(), room.id]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Добавить участника ----------
app.post('/api/rooms/:roomId/participants', async (req, res) => {
  try {
    const room = await getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Комната не найдена' });
    if (room.drawn) return res.status(400).json({ error: 'Жеребьёвка уже проведена' });

    const { name, description } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Имя обязательно' });

    const cleanName = name.trim();
    const cleanDesc = (description || '').trim();

    const existing = await pool.query(
      'SELECT 1 FROM participants WHERE room_id = $1 AND LOWER(name) = LOWER($2)',
      [room.id, cleanName]
    );
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'Такое имя уже есть' });
    }

    const id = nanoid(12);
    const token = nanoid(32);
    await pool.query(
      'INSERT INTO participants (id, room_id, name, token, description) VALUES ($1, $2, $3, $4, $5)',
      [id, room.id, cleanName, token, cleanDesc]
    );
    res.json({ id, name: cleanName, token, description: cleanDesc });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Список участников с личными токенами (только организатор) ----------
// POST, чтобы adminToken не попадал в URL и логи
app.post('/api/rooms/:roomId/admin/participants', async (req, res) => {
  try {
    const room = await getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Комната не найдена' });
    if (room.admin_token !== req.body.adminToken) {
      return res.status(403).json({ error: 'Нет прав' });
    }
    const result = await pool.query(
      'SELECT id, name, description, token FROM participants WHERE room_id = $1 ORDER BY id',
      [room.id]
    );
    res.json({ participants: result.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Изменить пожелания участника (только организатор) ----------
app.patch('/api/rooms/:roomId/participants/:participantId', async (req, res) => {
  try {
    const room = await getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Комната не найдена' });
    if (room.admin_token !== req.body.adminToken) {
      return res.status(403).json({ error: 'Нет прав' });
    }
    const description = String(req.body.description || '').trim();
    const result = await pool.query(
      'UPDATE participants SET description = $1 WHERE id = $2 AND room_id = $3 RETURNING id',
      [description, req.params.participantId, room.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Участник не найден' });
    res.json({ ok: true, description });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Удалить участника ----------
app.delete('/api/rooms/:roomId/participants/:participantId', async (req, res) => {
  try {
    const room = await getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Комната не найдена' });
    if (room.admin_token !== req.body.adminToken) {
      return res.status(403).json({ error: 'Нет прав' });
    }
    if (room.drawn) {
      return res.status(400).json({ error: 'После жеребьёвки менять нельзя' });
    }
    await pool.query('DELETE FROM participants WHERE id = $1 AND room_id = $2', [
      req.params.participantId,
      room.id,
    ]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- Жеребьёвка ----------
app.post('/api/rooms/:roomId/draw', async (req, res) => {
  try {
    const room = await getRoom(req.params.roomId);
    if (!room) return res.status(404).json({ error: 'Комната не найдена' });
    if (room.admin_token !== req.body.adminToken) {
      return res.status(403).json({ error: 'Только организатор может запустить жеребьёвку' });
    }
    if (room.drawn) return res.status(400).json({ error: 'Жеребьёвка уже проведена' });

    const parts = await getParticipants(room.id);
    if (parts.length < 2) {
      return res.status(400).json({ error: 'Нужно минимум 2 участника' });
    }

    const n = parts.length;
    let shuffled;
    let attempts = 0;
    const base = Array.from({ length: n }, (_, i) => i);

    do {
      shuffled = shuffle(base);
      attempts++;
      if (attempts > 1000) {
        shuffled = base.map((_, i) => (i + 1) % n);
        break;
      }
    } while (shuffled.some((v, i) => v === i));

    // Транзакция: обновляем receiver_id и флаг drawn
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (let giverIdx = 0; giverIdx < n; giverIdx++) {
        const receiverIdx = shuffled[giverIdx];
        await client.query('UPDATE participants SET receiver_id = $1 WHERE id = $2', [
          parts[receiverIdx].id,
          parts[giverIdx].id,
        ]);
      }
      await client.query('UPDATE rooms SET drawn = TRUE WHERE id = $1', [room.id]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    res.json({ ok: true, count: n });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Получить «своего» подопечного ----------
app.get('/api/participants/:token', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT p.id, p.name, p.room_id, p.receiver_id, r.name AS room_name, r.drawn
       FROM participants p
       JOIN rooms r ON r.id = p.room_id
       WHERE p.token = $1`,
      [req.params.token]
    );
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Участник не найден' });

    if (!row.drawn) {
      return res.json({
        drawn: false,
        roomId: row.room_id,
        participant: { name: row.name, roomName: row.room_name },
      });
    }

      const receiverResult = await pool.query('SELECT name, description FROM participants WHERE id = $1', [
      row.receiver_id,
    ]);
    const receiver = receiverResult.rows[0];

        res.json({
      drawn: true,
      roomId: row.room_id,
      participant: { name: row.name, roomName: row.room_name },
      receiver: receiver ? receiver.name : null,
      receiverDescription: receiver ? receiver.description : null, // <-- Добавили это
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});

// ---------- SPA fallback ----------
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------- Запуск ----------
const PORT = process.env.PORT || 3000;

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Сервер запущен на порту ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Не удалось инициализировать базу данных:', err);
    process.exit(1);
  });

// Страница просмотра отзывов: /admin/feedback?key=ВАШ_КЛЮЧ
app.get('/admin/feedback', async (req, res) => {
  const adminKey = process.env.ADMIN_KEY || 'santa_secret_key';
  if (req.query.key !== adminKey) {
    return res.status(403).send('<h1>403 — Доступ запрещён</h1><p>Укажите верный ?key= в адресе.</p>');
  }

  try {
    const result = await pool.query(
      'SELECT id, author, message, created_at FROM feedback ORDER BY created_at DESC'
    );
    const rows = result.rows;

    const itemsHtml = rows.length
      ? rows
          .map((r) => {
            const dateStr = new Date(Number(r.created_at)).toLocaleString('ru-RU', {
              dateStyle: 'medium',
              timeStyle: 'short',
            });
            const safeAuthor = String(r.author || 'Аноним')
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;');
            const safeMsg = String(r.message)
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/\n/g, '<br>');

            return `
              <div class="fb-card" id="fb-${r.id}">
                <div class="fb-top">
                  <strong>${safeAuthor}</strong>
                  <span>${dateStr}</span>
                </div>
                <div class="fb-body">${safeMsg}</div>
                <button class="del" onclick="delFb(${r.id})">Удалить</button>
              </div>`;
          })
          .join('')
      : '<p class="empty">Отзывов пока нет.</p>';

    res.send(`<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Отзывы — Тайный Санта</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0b3b2e; color: #1e3b2f; padding: 1.5rem; display: flex; justify-content: center; }
    .wrap { max-width: 720px; width: 100%; background: #fefcf7; border-radius: 1.5rem; padding: 2rem; }
    h1 { margin-bottom: 1rem; font-size: 1.6rem; }
    .fb-card { background: #f8f4ec; border: 1px solid #e7dfd1; border-radius: 1rem; padding: 1rem; margin-bottom: 1rem; }
    .fb-top { display: flex; justify-content: space-between; font-size: .85rem; color: #5c6b62; margin-bottom: .5rem; gap: .5rem; }
    .fb-body { line-height: 1.5; margin-bottom: .8rem; word-break: break-word; }
    .del { background: transparent; border: 1px solid #e0cbc0; color: #aa3e2b; border-radius: 1rem; padding: .25rem .75rem; cursor: pointer; font-size: .85rem; }
    .del:hover { background: #f8e3dc; }
    .empty { color: #6c7b72; font-style: italic; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>💬 Отзывы пользователей (${rows.length})</h1>
    ${itemsHtml}
  </div>
  <script>
    const key = new URLSearchParams(location.search).get('key');
    async function delFb(id) {
      if (!confirm('Удалить этот отзыв?')) return;
      const r = await fetch('/api/admin/feedback/' + id + '?key=' + encodeURIComponent(key), { method: 'DELETE' });
      if (r.ok) document.getElementById('fb-' + id)?.remove();
      else alert('Ошибка при удалении');
    }
  </script>
</body>
</html>`);
  } catch (e) {
    console.error(e);
    res.status(500).send('Ошибка сервера');
  }
});

// Удаление отзыва
app.delete('/api/admin/feedback/:id', async (req, res) => {
  const adminKey = process.env.ADMIN_KEY || 'santa_secret_key';
  if (req.query.key !== adminKey) {
    return res.status(403).json({ error: 'Доступ запрещён' });
  }
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Некорректный ID' });
    await pool.query('DELETE FROM feedback WHERE id = $1', [id]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Ошибка сервера' });
  }
});
