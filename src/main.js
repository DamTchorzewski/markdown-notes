const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const {
  getNotes,
  addNote,
  deleteNote,
  updateNoteImportance,
} = require("./database");

let mainWindow;

app.whenReady().then(() => {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });
  mainWindow.loadFile("./src/index.html");
});

// Pobieranie notatek
ipcMain.handle("get-notes", async () => {
  try {
    return await getNotes();
  } catch (error) {
    console.error("Błąd podczas pobierania notatek:", error);
    return [];
  }
});

// Zapis nowej notatki
ipcMain.on("save-note", async (event, note) => {
  try {
    await addNote(note.text, note.isImportant);
    event.reply("note-saved");
  } catch (error) {
    console.error("Błąd podczas zapisywania notatki:", error);
  }
});

// Usunięcie notatki
ipcMain.on("delete-note", async (event, text) => {
  try {
    await deleteNote(text);
    event.reply("note-deleted");
  } catch (error) {
    console.error("Błąd podczas usuwania notatki:", error);
  }
});

// Aktualizacja ważności notatki
ipcMain.on("update-note-importance", async (event, note) => {
  try {
    await updateNoteImportance(note.text, note.isImportant);
    event.reply("note-updated");
  } catch (error) {
    console.error("Błąd podczas aktualizacji notatki:", error);
  }
});

// Eksport notatek
ipcMain.handle("export-notes", async () => {
  try {
    const { filePath } = await dialog.showSaveDialog({
      title: "Zapisz notatki",
      defaultPath: "notes.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });

    if (!filePath) return;

    const notes = await getNotes();
    fs.writeFile(filePath, JSON.stringify(notes, null, 2), (err) => {
      if (err) console.error("Błąd podczas zapisywania pliku:", err);
      else console.log("Notatki wyeksportowane!");
    });
  } catch (error) {
    console.error("Błąd podczas eksportu notatek:", error);
  }
});

// Import notatek
ipcMain.handle("import-notes", async () => {
  try {
    const { filePaths } = await dialog.showOpenDialog({
      title: "Otwórz plik z notatkami",
      filters: [{ name: "JSON", extensions: ["json"] }],
      properties: ["openFile"],
    });

    if (!filePaths || !filePaths[0]) return;

    fs.readFile(filePaths[0], "utf8", async (err, data) => {
      if (err) {
        console.error("Błąd podczas odczytu pliku:", err);
        return;
      }

      try {
        const notes = JSON.parse(data);

        for (const note of notes) {
          await addNote(note.content, note.important);
        }

        console.log("Notatki zaimportowane!");
      } catch (error) {
        console.error("Błąd podczas parsowania JSON:", error);
      }
    });
  } catch (error) {
    console.error("Błąd podczas importu notatek:", error);
  }
});

console.log("Baza danych SQLite podłączona i gotowa do pracy! 🚀");
