const { ipcRenderer } = require("electron");

document.addEventListener("DOMContentLoaded", () => {
  const noteInput = document.getElementById("note-input");
  const addNoteBtn = document.getElementById("add-note-btn");
  const notesList = document.getElementById("notes-list");
  const toggleThemeBtn = document.getElementById("toggle-theme");
  const deleteSelectedBtn = document.getElementById("delete-selected-btn");

  // 🌗 Tryb ciemny/jasny
  toggleThemeBtn.addEventListener("click", () => {
    document.body.classList.toggle("dark-mode");
  });

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey && event.key === "d") {
      event.preventDefault();
      document.body.classList.toggle("dark-mode");
    }
  });

  // Pobieramy element komunikatu o błędzie
  const errorMessage = document.getElementById("error-message");

  // 📝 Dodawanie nowej notatki
  addNoteBtn.addEventListener("click", () => {
    const noteText = noteInput.value.trim();
    if (noteText === "") {
      errorMessage.style.display = "block"; // Pokazujemy komunikat
      noteInput.focus(); // Przywracamy fokus
      return;
    }

    errorMessage.style.display = "none"; // Ukrywamy komunikat, jeśli wszystko OK
    addNoteToDB(noteText);
    noteInput.value = "";
    noteInput.focus(); // Zapewniamy płynne dodawanie kolejnych notatek
  });

  // ⏎ Obsługa klawisza Enter
  noteInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") {
      addNoteBtn.click();
    }
  });

  // Ukrywanie błędu po wpisaniu czegokolwiek w input
  noteInput.addEventListener("input", () => {
    if (noteInput.value.trim() !== "") {
      errorMessage.style.display = "none";
    }
  });

  // 🗑️ Usuwanie zaznaczonych notatek
  deleteSelectedBtn.addEventListener("click", () => {
    const selectedNotes = document.querySelectorAll(".note-checkbox:checked");
    selectedNotes.forEach((checkbox) => {
      const noteText = checkbox.parentElement
        .querySelector(".note-content")
        .textContent.trim();
      deleteNoteFromDB(noteText);
    });
  });

  // 📌 Funkcja dodająca notatkę do UI
  function addNoteToUI(text, isImportant = false) {
    const li = document.createElement("li");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.classList.add("note-checkbox");

    const noteContent = document.createElement("div");
    noteContent.classList.add("note-content");
    noteContent.textContent = text;

    const importantBtn = document.createElement("button");
    importantBtn.textContent = "⭐";
    importantBtn.addEventListener("click", () => {
      li.classList.toggle("important");
      updateNoteImportance(text, li.classList.contains("important"));
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.textContent = "❌";
    deleteBtn.addEventListener("click", () => {
      deleteNoteFromDB(text);
    });

    const noteButtons = document.createElement("div");
    noteButtons.classList.add("note-buttons");
    noteButtons.appendChild(importantBtn);
    noteButtons.appendChild(deleteBtn);

    li.appendChild(checkbox);
    li.appendChild(noteContent);
    li.appendChild(noteButtons);

    if (isImportant) li.classList.add("important");
    li.addEventListener("click", () => {
      document
        .querySelectorAll("li")
        .forEach((note) => note.classList.remove("selected"));
      li.classList.add("selected");
    });

    notesList.appendChild(li);
  }

  // 💾 Funkcje obsługi bazy danych
  function addNoteToDB(text) {
    ipcRenderer.send("save-note", { text, isImportant: false });
  }

  function deleteNoteFromDB(text) {
    ipcRenderer.send("delete-note", text);
  }

  function updateNoteImportance(text, isImportant) {
    ipcRenderer.send("update-note-importance", { text, isImportant });
  }

  function loadNotesFromDB() {
    ipcRenderer.invoke("get-notes").then((notes) => {
      notesList.innerHTML = ""; // 🔥 Wyczyść listę przed dodaniem notatek
      notes.forEach((note) => addNoteToUI(note.content, note.important));
    });
  }

  ipcRenderer.on("note-saved", loadNotesFromDB);
  ipcRenderer.on("note-deleted", loadNotesFromDB);
  ipcRenderer.on("note-updated", loadNotesFromDB);

  // 🔄 Wczytaj notatki na start
  loadNotesFromDB();

  document.querySelectorAll(".filter button").forEach((button) => {
    button.addEventListener("click", () => {
      const filter = button.getAttribute("data-filter");
      filterNotes(filter);
    });
  });

  function filterNotes(filter) {
    const notes = document.querySelectorAll("#notes-list li");
    notes.forEach((note) => {
      switch (filter) {
        case "all":
          note.style.display = "";
          break;
        case "important":
          note.style.display = note.classList.contains("important")
            ? ""
            : "none";
          break;
        case "normal":
          note.style.display = note.classList.contains("important")
            ? "none"
            : "";
          break;
      }
    });
  }

  // Przeciąganie i upuszczanie notatek
  notesList.addEventListener("dragstart", (event) => {
    if (event.target.tagName === "LI") {
      event.target.classList.add("dragging");
    }
  });

  notesList.addEventListener("dragend", (event) => {
    if (event.target.tagName === "LI") {
      event.target.classList.remove("dragging");
    }
  });

  notesList.addEventListener("dragover", (event) => {
    event.preventDefault();
    const draggingNote = document.querySelector(".dragging");
    const afterElement = getDragAfterElement(notesList, event.clientY);
    if (afterElement == null) {
      notesList.appendChild(draggingNote);
    } else {
      notesList.insertBefore(draggingNote, afterElement);
    }
  });

  function getDragAfterElement(container, y) {
    const draggableElements = [
      ...container.querySelectorAll("li:not(.dragging)"),
    ];

    return draggableElements.reduce(
      (closest, child) => {
        const box = child.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) {
          return { offset: offset, element: child };
        } else {
          return closest;
        }
      },
      { offset: Number.NEGATIVE_INFINITY }
    ).element;
  }

  // Dodajmy obsługę kliknięcia dla istniejących przycisków
  document.getElementById("export-notes-btn").addEventListener("click", () => {
    ipcRenderer.invoke("export-notes");
  });

  document.getElementById("import-notes-btn").addEventListener("click", () => {
    ipcRenderer.invoke("import-notes");
  });
});
