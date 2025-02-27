const { ipcRenderer } = require("electron");
const i18next = require("i18next");
const Backend = require("i18next-fs-backend");
const path = require("path");

// Inicjalizacja i18next do obsługi wielojęzyczności
i18next.use(Backend).init(
  {
    lng: "en", // Domyślny język
    fallbackLng: "en", // Język zapasowy
    backend: {
      loadPath: path.join(__dirname, "locales/{{lng}}.json"), // Ścieżka do plików tłumaczeń
    },
  },
  (err, t) => {
    if (err) {
      console.error("Error initializing i18next:", err);
      return;
    }
    updateUI(t);
  }
);

document.addEventListener("DOMContentLoaded", () => {
  const taskInput = document.getElementById("task-input");
  const addTaskBtn = document.getElementById("add-task-btn");
  const tasksList = document.getElementById("tasks-list");
  const toggleThemeBtn = document.getElementById("toggle-theme");
  const deleteSelectedBtn = document.getElementById("delete-selected-btn");
  const completeSelectedBtn = document.getElementById("complete-selected-btn");
  const languageSelect = document.getElementById("language-select");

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

  // 📝 Dodawanie nowego zadania
  addTaskBtn.addEventListener("click", () => {
    const taskText = taskInput.value.trim();
    if (taskText === "") {
      errorMessage.style.display = "block";
      taskInput.focus();
      return;
    }

    errorMessage.style.display = "none";
    addTaskToDB(taskText);
    taskInput.value = "";
    taskInput.focus();
  });

  // ⏎ Obsługa klawisza Enter
  taskInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") {
      addTaskBtn.click();
    }
  });

  // Ukrywanie błędu po wpisaniu czegokolwiek w input
  taskInput.addEventListener("input", () => {
    if (taskInput.value.trim() !== "") {
      errorMessage.style.display = "none";
    }
  });

  // 🗑️ Usuwanie zaznaczonych zadań
  deleteSelectedBtn.addEventListener("click", () => {
    const selectedTasks = document.querySelectorAll(".task-checkbox:checked");
    selectedTasks.forEach((checkbox) => {
      const taskText = checkbox.parentElement.querySelector(".task-content").textContent.trim();
      deleteTaskFromDB(taskText);
    });
  });

  // ✅ Zmiana statusu zaznaczonych zadań
  completeSelectedBtn.addEventListener("click", () => {
    const selectedTasks = document.querySelectorAll(".task-checkbox:checked");
    selectedTasks.forEach((checkbox) => {
      const taskText = checkbox.parentElement.querySelector(".task-content").textContent.trim();
      const isCompleted = checkbox.parentElement.classList.contains("completed");
      updateTaskCompletion(taskText, !isCompleted);
    });
  });

  // 📌 Funkcja dodająca zadanie do interfejsu użytkownika
  function addTaskToUI(text, isCompleted = false) {
    const li = document.createElement("li");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.classList.add("task-checkbox");

    const taskContent = document.createElement("div");
    taskContent.classList.add("task-content");
    taskContent.textContent = text;

    const markCompletedBtn = document.createElement("button");
    markCompletedBtn.textContent = isCompleted ? "Renew" : "Complete";
    markCompletedBtn.classList.add("mark-completed-btn");
    markCompletedBtn.addEventListener("click", () => {
      const newCompletedStatus = !li.classList.contains("completed");
      li.classList.toggle("completed");
      markCompletedBtn.textContent = newCompletedStatus ? "Renew" : "Complete";
      updateTaskCompletion(text, newCompletedStatus);
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => {
      deleteTaskFromDB(text);
    });

    const taskButtons = document.createElement("div");
    taskButtons.classList.add("task-buttons");
    taskButtons.appendChild(markCompletedBtn);
    taskButtons.appendChild(deleteBtn);

    li.appendChild(checkbox);
    li.appendChild(taskContent);
    li.appendChild(taskButtons);

    if (isCompleted) li.classList.add("completed");

    tasksList.appendChild(li);
  }

  // 💾 Obsługa bazy danych
  function addTaskToDB(text) {
    ipcRenderer.send("save-task", { text, isCompleted: false });
  }

  function deleteTaskFromDB(text) {
    ipcRenderer.send("delete-task", text);
  }

  function updateTaskCompletion(text, isCompleted) {
    ipcRenderer.send("update-task-completion", { text, isCompleted });
  }

  function loadTasksFromDB() {
    ipcRenderer.invoke("get-tasks").then((tasks) => {
      tasksList.innerHTML = "";
      tasks.forEach((task) => addTaskToUI(task.content, task.completed));
    });
  }

  ipcRenderer.on("task-saved", loadTasksFromDB);
  ipcRenderer.on("task-deleted", loadTasksFromDB);
  ipcRenderer.on("task-updated", loadTasksFromDB);

  loadTasksFromDB();

  document.querySelectorAll(".filter button").forEach((button) => {
    button.addEventListener("click", () => {
      const filter = button.getAttribute("data-filter");
      filterTasks(filter);
    });
  });

  function filterTasks(filter) {
    const tasks = document.querySelectorAll("#tasks-list li");
    tasks.forEach((task) => {
      switch (filter) {
        case "all":
          task.style.display = "";
          break;
        case "active":
          task.style.display = task.classList.contains("completed") ? "none" : "";
          break;
        case "completed":
          task.style.display = task.classList.contains("completed") ? "" : "none";
          break;
      }
    });
  }



  // Przeciąganie i upuszczanie zadań
  tasksList.addEventListener("dragstart", (event) => {
    if (event.target.tagName === "LI") {
      event.target.classList.add("dragging");
    }
  });

  tasksList.addEventListener("dragend", (event) => {
    if (event.target.tagName === "LI") {
      event.target.classList.remove("dragging");
    }
  });

  tasksList.addEventListener("dragover", (event) => {
    event.preventDefault();
    const draggingTask = document.querySelector(".dragging");
    const afterElement = getDragAfterElement(tasksList, event.clientY);
    if (afterElement == null) {
      tasksList.appendChild(draggingTask);
    } else {
      tasksList.insertBefore(draggingTask, afterElement);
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
  document.getElementById("export-tasks-btn").addEventListener("click", () => {
    ipcRenderer.invoke("export-tasks");
  });

  document.getElementById("import-tasks-btn").addEventListener("click", () => {
    ipcRenderer.invoke("import-tasks");
  });

  // Zmiana języka
  languageSelect.addEventListener("change", (event) => {
    const selectedLanguage = event.target.value;
    ipcRenderer.send("change-language", selectedLanguage);
  });

  ipcRenderer.on("language-changed", (event, lng) => {
    i18next.changeLanguage(lng, (err, t) => {
      if (err) {
        console.error("Błąd podczas zmiany języka:", err);
        return;
      }
      updateUI(t);
    });
  });

  function updateUI(t) {
    document.getElementById("header").textContent = t("header");
    document.title = t("title");
    taskInput.placeholder = t("add_task_placeholder");
    addTaskBtn.textContent = t("add_task_button");
    deleteSelectedBtn.textContent = t("delete_selected_button");
    completeSelectedBtn.textContent = t("complete_selected_button");
    document.getElementById("export-tasks-btn").textContent = t("export_tasks_button");
    document.getElementById("import-tasks-btn").textContent = t("import_tasks_button");
    toggleThemeBtn.textContent = t("toggle_theme_button");
    document.querySelector("[data-filter='all']").textContent = t("all_filter");
    document.querySelector("[data-filter='active']").textContent = t("active_filter");
    document.querySelector("[data-filter='completed']").textContent = t("completed_filter");
    errorMessage.textContent = t("error_message");

    document.querySelectorAll(".task-buttons .mark-completed-btn").forEach((button) => {
      const taskItem = button.closest("li");
      const isCompleted = taskItem.classList.contains("completed");
      button.textContent = isCompleted ? t("renew_button") : t("complete_button");
    });

    document.querySelectorAll(".task-buttons button:last-child").forEach((button) => {
      button.textContent = t("delete_button");
    });
  }
});
