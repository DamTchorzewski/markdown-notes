const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const i18next = require("i18next");
const Backend = require("i18next-fs-backend");
const {
  getTasks,
  addTask,
  deleteTask,
  updateTaskCompletion,
} = require("./database");

i18next.use(Backend).init({
  lng: "pl", // Ustawienie języka na polski (można zmienić na inny język)
  fallbackLng: "pl", // Język zapasowy w przypadku braku tłumaczenia
  backend: {
    loadPath: path.join(__dirname, "locales/{{lng}}.json"), // Ścieżka do plików z tłumaczeniami
  },
});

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

// Language change handler (Zmiana języka)
ipcMain.on("change-language", (event, lng) => {
  i18next.changeLanguage(lng).then(() => {
    event.reply("language-changed", lng); // Wysłanie odpowiedzi z nowym językiem
  });
});

// Fetching tasks (Pobieranie zadań)
ipcMain.handle("get-tasks", async () => {
  try {
    return await getTasks(); // Zwracanie zadań z bazy danych
  } catch (error) {
    console.error("Error while fetching tasks:", error);
    return []; // W przypadku błędu zwrócenie pustej tablicy
  }
});

// Saving new task (Zapis nowego zadania)
ipcMain.on("save-task", async (event, task) => {
  try {
    await addTask(task.text, task.isCompleted); // Dodanie zadania do bazy danych
    event.reply("task-saved"); // Wysłanie informacji o zapisaniu zadania
  } catch (error) {
    console.error("Error while saving task:", error);
  }
});

// Deleting task (Usunięcie zadania)
ipcMain.on("delete-task", async (event, text) => {
  try {
    await deleteTask(text); // Usunięcie zadania z bazy danych
    event.reply("task-deleted"); // Wysłanie informacji o usunięciu zadania
  } catch (error) {
    console.error("Error while deleting task:", error);
  }
});

// Updating task completion (Aktualizacja ukończenia zadania)
ipcMain.on("update-task-completion", async (event, task) => {
  try {
    await updateTaskCompletion(task.text, task.isCompleted); // Aktualizacja statusu ukończenia zadania
    event.reply("task-updated"); // Wysłanie informacji o zaktualizowaniu zadania
  } catch (error) {
    console.error("Error while updating task:", error);
  }
});

// Exporting tasks (Eksportowanie zadań)
ipcMain.handle("export-tasks", async () => {
  try {
    const { filePath } = await dialog.showSaveDialog({
      title: "Save tasks", // Tytuł okna zapisu
      defaultPath: "tasks.json", // Domyślna nazwa pliku
      filters: [{ name: "JSON", extensions: ["json"] }], // Filtr do zapisania pliku JSON
    });

    if (!filePath) return; // Jeśli nie wybrano ścieżki, zakończ

    const tasks = await getTasks(); // Pobranie zadań
    fs.writeFile(filePath, JSON.stringify(tasks, null, 2), (err) => { // Zapisanie zadań do pliku
      if (err) console.error("Error while saving file:", err);
      else console.log("Tasks exported!"); // Potwierdzenie eksportu
    });
  } catch (error) {
    console.error("Error while exporting tasks:", error);
  }
});

// Importing tasks (Importowanie zadań)
ipcMain.handle("import-tasks", async () => {
  try {
    const { filePaths } = await dialog.showOpenDialog({
      title: "Open task file", // Tytuł okna otwierania pliku
      filters: [{ name: "JSON", extensions: ["json"] }], // Filtr do otwierania pliku JSON
      properties: ["openFile"], // Tylko opcja otwierania pliku
    });

    if (!filePaths || !filePaths[0]) return; // Jeśli nie wybrano pliku, zakończ

    fs.readFile(filePaths[0], "utf8", async (err, data) => { // Odczyt pliku
      if (err) {
        console.error("Error while reading file:", err);
        return;
      }

      try {
        const tasks = JSON.parse(data); // Parsowanie danych JSON

        for (const task of tasks) {
          await addTask(task.content, task.completed); // Dodanie każdego zadania do bazy danych
        }

        console.log("Tasks imported!"); // Potwierdzenie importu
      } catch (error) {
        console.error("Error while parsing JSON:", error);
      }
    });
  } catch (error) {
    console.error("Error while importing tasks:", error);
  }
});

console.log("SQLite database connected and ready for use! ");
