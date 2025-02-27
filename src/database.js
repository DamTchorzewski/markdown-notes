const sqlite3 = require("sqlite3").verbose();
const db = new sqlite3.Database("./database.sqlite");

// Tworzenie tabeli, jeśli nie istnieje
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content TEXT NOT NULL,
      completed BOOLEAN DEFAULT 0
    )
  `);
});

// Funkcje obsługi bazy danych
const getTasks = () => {
  return new Promise((resolve, reject) => {
    db.all("SELECT id, content, completed FROM tasks", (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

const addTask = (content, completed = false) => {
  return new Promise((resolve, reject) => {
    db.run(
      "INSERT INTO tasks (content, completed) VALUES (?, ?)",
      [content, completed],
      function (err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

const deleteTask = (content) => {
  return new Promise((resolve, reject) => {
    db.run("DELETE FROM tasks WHERE content = ?", [content], function (err) {
      if (err) reject(err);
      else resolve(this.changes);
    });
  });
};

const updateTaskCompletion = (content, completed) => {
  return new Promise((resolve, reject) => {
    db.run(
      "UPDATE tasks SET completed = ? WHERE content = ?",
      [completed, content],
      function (err) {
        if (err) reject(err);
        else resolve(this.changes);
      }
    );
  });
};

module.exports = {
  db,
  getTasks,
  addTask,
  deleteTask,
  updateTaskCompletion,
};
