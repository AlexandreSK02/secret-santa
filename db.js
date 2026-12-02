const { Pool } = require('pg');

// Render автоматически передаёт DATABASE_URL, если вы свяжете базу с сервисом.
// Используем Internal URL (быстрее и без SSL внутри сети Render).
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('render.com')
    ? { rejectUnauthorized: false }
    : false,
});

// Создание таблиц при старте (идемпотентно)
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      admin_token TEXT NOT NULL,
      drawn BOOLEAN NOT NULL DEFAULT FALSE,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS participants (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      name TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      receiver_id TEXT,
      FOREIGN KEY (room_id) REFERENCES rooms(id)
    );

    CREATE INDEX IF NOT EXISTS idx_participants_room ON participants(room_id);
  `);
}

module.exports = { pool, initDb };
