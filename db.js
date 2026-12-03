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
      description TEXT DEFAULT '',
      FOREIGN KEY (room_id) REFERENCES rooms(id)
    );

    CREATE INDEX IF NOT EXISTS idx_participants_room ON participants(room_id);
    
    -- Безопасное добавление колонки, если таблица уже была создана ранее
    DO $$ 
    BEGIN 
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='participants' AND column_name='description') THEN
        ALTER TABLE participants ADD COLUMN description TEXT DEFAULT '';
      END IF;
    END $$;
  `);
}

module.exports = { pool, initDb };
