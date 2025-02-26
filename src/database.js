const sqlite3 = require("sqlite3").verbose();
const db = new sqlite3.Database("./database.sqlite");

// Tworzenie tabeli, jeśli nie istnieje
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content TEXT NOT NULL,
      important BOOLEAN DEFAULT 0
    )
  `);
});

// Funkcje obsługi bazy danych
const getNotes = () => {
  return new Promise((resolve, reject) => {
    db.all("SELECT id, content, important FROM notes", (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

const addNote = (content, important = false) => {
  return new Promise((resolve, reject) => {
    db.run(
      "INSERT INTO notes (content, important) VALUES (?, ?)",
      [content, important],
      function (err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

const deleteNote = (content) => {
  return new Promise((resolve, reject) => {
    db.run("DELETE FROM notes WHERE content = ?", [content], function (err) {
      if (err) reject(err);
      else resolve(this.changes);
    });
  });
};

const updateNoteImportance = (content, important) => {
  return new Promise((resolve, reject) => {
    db.run(
      "UPDATE notes SET important = ? WHERE content = ?",
      [important, content],
      function (err) {
        if (err) reject(err);
        else resolve(this.changes);
      }
    );
  });
};

module.exports = {
  db,
  getNotes,
  addNote,
  deleteNote,
  updateNoteImportance,
};
