(() => {
  const PRESETS = {
    default: {
      filename: "main.c",
      code: `int main() {
    int a = 5;
    int b = 3;
    int c = a + b;
    return c;
}`
    },
    multiplicacion: {
      filename: "multiplicacion.c",
      code: `int main() {
    int a = 7;
    int b = 6;
    int resultado = a * b;
    return resultado;
}`
    },
    division: {
      filename: "division.c",
      code: `int main() {
    int dividendo = 29;
    int divisor = 4;
    int cociente = 0;
    int resto = dividendo;
    while (resto >= divisor) {
        resto -= divisor;
        cociente++;
    }
    return cociente;
}`
    },
    factorial: {
      filename: "factorial.c",
      code: `int main() {
    int n = 5;
    int fact = 1;
    for (int i = 2; i <= n; i++) {
        fact *= i;
    }
    return fact;
}`
    },
    fibonacci: {
      filename: "fibonacci.c",
      code: `int main() {
    int n = 8;
    int a = 0;
    int b = 1;
    int temp = 0;
    for (int i = 0; i < n; i++) {
        temp = a + b;
        a = b;
        b = temp;
    }
    return a;
}`
    },
    burbuja: {
      filename: "burbuja.c",
      code: `int main() {
    int arr[5] = {9, 3, 7, 1, 5};
    int n = 5;
    int tmp = 0;
    for (int i = 0; i < n - 1; i++) {
        for (int j = 0; j < n - 1 - i; j++) {
            if (arr[j] > arr[j + 1]) {
                tmp = arr[j];
                arr[j] = arr[j + 1];
                arr[j + 1] = tmp;
            }
        }
    }
    return arr[0];
}`
    },
    quicksort: {
      filename: "quicksort.c",
      code: `int main() {
    int arr[6] = {8, 2, 6, 4, 9, 1};
    int stack[12];
    int top = 0;
    stack[top] = 0;
    top++;
    stack[top] = 5;
    while (top >= 0) {
        int high = stack[top];
        top--;
        int low = stack[top];
        top--;
        int pivot = arr[high];
        int i = low - 1;
        for (int j = low; j < high; j++) {
            if (arr[j] <= pivot) {
                i++;
                int tmp = arr[i];
                arr[i] = arr[j];
                arr[j] = tmp;
            }
        }
        int p = i + 1;
        int t2 = arr[p];
        arr[p] = arr[high];
        arr[high] = t2;
        if (p - 1 > low) {
            top++; stack[top] = low;
            top++; stack[top] = p - 1;
        }
        if (p + 1 < high) {
            top++; stack[top] = p + 1;
            top++; stack[top] = high;
        }
    }
    return arr[0];
}`
    },
    suma_arreglo: {
      filename: "suma_arreglo.c",
      code: `int main() {
    int arr[6] = {4, 8, 15, 16, 23, 42};
    int n = 6;
    int suma = 0;
    for (int i = 0; i < n; i++) {
        suma += arr[i];
    }
    return suma;
}`
    },
    maximo_arreglo: {
      filename: "maximo_arreglo.c",
      code: `int main() {
    int arr[6] = {14, 7, 42, 19, 88, 23};
    int n = 6;
    int max = arr[0];
    for (int i = 1; i < n; i++) {
        if (arr[i] > max) {
            max = arr[i];
        }
    }
    return max;
}`
    },
    busqueda_binaria: {
      filename: "busqueda_binaria.c",
      code: `int main() {
    int arr[7] = {3, 8, 12, 17, 23, 31, 45};
    int objetivo = 23;
    int low = 0;
    int high = 6;
    int encontrado = -1;
    while (low <= high) {
        int mid = (low + high) >> 1;
        int val = arr[mid];
        if (val == objetivo) {
            encontrado = mid;
            break;
        }
        if (val < objetivo) {
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return encontrado;
}`
    },
    invertir_arreglo: {
      filename: "invertir_arreglo.c",
      code: `int main() {
    int arr[6] = {10, 20, 30, 40, 50, 60};
    int izq = 0;
    int der = 5;
    int tmp = 0;
    while (izq < der) {
        tmp = arr[izq];
        arr[izq] = arr[der];
        arr[der] = tmp;
        izq++;
        der--;
    }
    return arr[0];
}`
    },
    insercion: {
      filename: "insercion.c",
      code: `int main() {
    int arr[5] = {12, 5, 9, 1, 7};
    int n = 5;
    for (int i = 1; i < n; i++) {
        int clave = arr[i];
        int j = i - 1;
        while (j >= 0 && arr[j] > clave) {
            arr[j + 1] = arr[j];
            j--;
        }
        arr[j + 1] = clave;
    }
    return arr[0];
}`
    }
  };

  const DEFAULT_CODE = PRESETS.default.code;

  const editor = document.getElementById("c-editor");
  const fileInput = document.getElementById("c-file-input");
  const uploadBtn = document.getElementById("btn-upload");
  const presetDrawer = document.getElementById("preset-drawer");
  const loadOtherBtn = document.getElementById("btn-load-other");
  const resetBtn = document.getElementById("btn-reset");
  const dropZone = document.getElementById("drop-zone");
  const activeFilename = document.getElementById("active-filename");
  const editorStatus = document.getElementById("editor-status");
  const compileErrorBox = document.getElementById("compile-error");
  const compileBtnLabel = document.querySelector(".btn-compile");
  const runCheckbox = document.getElementById("run");
  const baseNames = document.querySelectorAll(".out-basename");

  // ---------- Selector flotante de arquitectura al hacer scroll ----------
  const isaRow = document.querySelector(".isa-row");
  const isaFloat = document.getElementById("isa-float");
  if (isaRow && isaFloat && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        const scrolledPast = !entry.isIntersecting && entry.boundingClientRect.bottom < 0;
        isaFloat.classList.toggle("is-visible", scrolledPast);
      },
      { threshold: 0 }
    );
    observer.observe(isaRow);
  }

  // ---------- Editor: altura automática y bloqueo al compilar ----------
  function autosize() {
    editor.style.height = "auto";
    editor.style.height = editor.scrollHeight + 2 + "px";
  }

  function closePresetDrawer() {
    if (!presetDrawer) return;
    presetDrawer.hidden = true;
    uploadBtn.setAttribute("aria-expanded", "false");
  }

  function setLocked(locked) {
    editor.readOnly = locked;
    uploadBtn.disabled = locked;
    resetBtn.disabled = locked;
    dropZone.classList.toggle("is-locked", locked);
    if (locked) closePresetDrawer();
  }

  function escHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // ---------- Validación en tiempo real de librerías (ANTES de compilar) ----------
  function validateLibrariesBeforeCompile() {
    if (!window.C2ASM || typeof window.C2ASM.checkLibraries !== "function") return true;
    const libErrors = window.C2ASM.checkLibraries(editor.value);
    if (libErrors.length > 0) {
      if (runCheckbox.checked) {
        runCheckbox.checked = false;
        setLocked(false);
      }
      runCheckbox.disabled = true;
      if (compileBtnLabel) compileBtnLabel.classList.add("is-blocked");
      if (compileErrorBox) {
        compileErrorBox.hidden = false;
        compileErrorBox.innerHTML =
          `<b>✖ Librerías detectadas — elimina cualquier proceso que requiera bibliotecas antes de compilar:</b><br>` +
          libErrors.map((e) => `• Línea ${e.line}: ${escHtml(e.message)}`).join("<br>");
      }
      editorStatus.innerHTML = `✖ No se puede compilar: se detectaron <b>${libErrors.length}</b> uso(s) de bibliotecas externas.`;
      return false;
    }

    runCheckbox.disabled = false;
    if (compileBtnLabel) compileBtnLabel.classList.remove("is-blocked");
    if (compileErrorBox) {
      compileErrorBox.hidden = true;
      compileErrorBox.textContent = "";
    }
    return true;
  }

  editor.addEventListener("input", () => {
    autosize();
    const ok = validateLibrariesBeforeCompile();
    if (ok && runCheckbox.checked) compileAll();
  });
  window.addEventListener("resize", autosize);

  function initialState() {
    editor.value = DEFAULT_CODE;
    runCheckbox.checked = false;
    setLocked(false);
    autosize();
    validateLibrariesBeforeCompile();
  }
  initialState();
  window.addEventListener("pageshow", (e) => { if (e.persisted) initialState(); });

  // ---------- Compilador C -> ASM (compiler.js) ----------
  const ISA_NAMES = { riscv: "RISC-V", mips: "MIPS", arm: "ARM" };
  const SIM_URLS = {
    riscv: "https://cpulator.01xz.net/?sys=rv32-de1soc",
    mips: "https://cpulator.01xz.net/?sys=mipsr5b",
    arm: "https://cpulator.01xz.net/?sys=arm-de1soc"
  };
  const asmStatus = document.querySelector('.tab-pane[data-pane="asm"] .pane-status');
  const simExternalBtn = document.getElementById("btn-sim-external");
  let lastResults = {};

  function activeIsa() {
    if (document.getElementById("isa-mips").checked) return "mips";
    if (document.getElementById("isa-arm").checked) return "arm";
    return "riscv";
  }

  function formatErrorList(err, isa) {
    const cc = isa === "arm" ? "@" : "#";
    const list = Array.isArray(err.errors) && err.errors.length
      ? err.errors
      : [{ line: err.line || 0, message: err.message || String(err) }];
    const header = `<span class="c">${cc} COMPILACIÓN DETENIDA · ${list.length} error(es) encontrado(s):</span>`;
    const lines = list.map((e, idx) => {
      const where = e.line ? `Línea ${e.line}: ` : "";
      return `<span class="c">${cc} [${idx + 1}] ${escHtml(where + e.message)}</span>`;
    });
    return [header, ...lines].join("\n");
  }

  function updateStatus() {
    const isa = activeIsa();
    const r = lastResults[isa];
    if (!r || !runCheckbox.checked) {
      if (simExternalBtn) simExternalBtn.hidden = true;
      return;
    }
    if (r.error) {
      const list = Array.isArray(r.error.errors) ? r.error.errors : null;
      if (list && list.length > 1) {
        editorStatus.innerHTML = `✖ <b>${ISA_NAMES[isa]}</b> · Se encontraron <b>${list.length} errores</b>. Revisa la pestaña ASM.`;
      } else {
        const first = list ? list[0] : r.error;
        const where = first.line ? `Línea ${first.line}: ` : "";
        editorStatus.innerHTML = `✖ <b>${ISA_NAMES[isa]}</b> · ${where}${escHtml(first.message)}`;
      }
      if (asmStatus) asmStatus.textContent = "ERROR ✖";
      if (simExternalBtn) simExternalBtn.hidden = true;
    } else {
      editorStatus.innerHTML = `✔ Compilado a <b>${ISA_NAMES[isa]}</b> · ${r.instructions} instrucciones · variables: ${
        r.vars.map((v) => `<code>${v.name}→${v.reg}</code>`).join(" ") || "ninguna"}`;
      if (asmStatus) asmStatus.textContent = "OK ✔";
      if (simExternalBtn) {
        simExternalBtn.href = SIM_URLS[isa];
        simExternalBtn.hidden = false;
      }
    }
  }

  function compileAll() {
    if (!validateLibrariesBeforeCompile()) return;
    lastResults = {};
    ["riscv", "mips", "arm"].forEach((isa) => {
      const pre = document.querySelector(`.tab-pane[data-pane="asm"] pre[data-isa="${isa}"]`);
      try {
        const r = window.C2ASM.compile(editor.value, isa);
        lastResults[isa] = r;
        pre.innerHTML = r.html;
      } catch (err) {
        lastResults[isa] = { error: err };
        pre.innerHTML = formatErrorList(err, isa);
      }
    });
    updateStatus();
  }

  runCheckbox.addEventListener("change", () => {
    if (runCheckbox.checked && !validateLibrariesBeforeCompile()) return;
    setLocked(runCheckbox.checked);
    if (runCheckbox.checked) {
      compileAll();
    } else if (simExternalBtn) {
      simExternalBtn.hidden = true;
    }
  });

  document.querySelectorAll('input[name="isa"]').forEach((r) => r.addEventListener("change", () => {
    if (runCheckbox.checked) updateStatus();
  }));

  function setProjectFilename(filename) {
    const cleanName = filename || "main.c";
    const base = cleanName.replace(/\.[^/.]+$/, "") || "main";
    activeFilename.textContent = cleanName;
    baseNames.forEach((el) => {
      el.textContent = base;
    });
  }

  function loadSourceFile(file) {
    if (!file || runCheckbox.checked) return;
    const validExt = /\.(c|h|txt)$/i.test(file.name);
    if (!validExt) {
      editorStatus.innerHTML = `Formato no válido (<b>${escHtml(file.name)}</b>). Usa un archivo <code>.c</code>.`;
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      editor.value = e.target.result;
      autosize();
      setProjectFilename(file.name);
      closePresetDrawer();
      if (!validateLibrariesBeforeCompile()) return; // muestra error y no compila
      runCheckbox.checked = true;
      setLocked(true);
      compileAll();
      if (window.C2HDL) window.C2HDL.run();
    };
    reader.readAsText(file, "UTF-8");
  }

  // Botón "CARGAR .C": abre/cierra la sección de algoritmos precargados
  uploadBtn.addEventListener("click", () => {
    if (runCheckbox.checked || !presetDrawer) return;
    const willOpen = presetDrawer.hidden;
    presetDrawer.hidden = !willOpen;
    uploadBtn.setAttribute("aria-expanded", String(willOpen));
  });

  // Selección de un algoritmo precargado
  document.querySelectorAll(".preset-btn[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = PRESETS[btn.dataset.preset];
      if (!preset || runCheckbox.checked) return;
      editor.value = preset.code;
      autosize();
      setProjectFilename(preset.filename);
      closePresetDrawer();
      if (validateLibrariesBeforeCompile()) {
        editorStatus.innerHTML = `Ejemplo <b>${escHtml(preset.filename)}</b> cargado. Pulsa <b>COMPILAR</b> para generar las salidas.`;
      }
    });
  });

  // Opción "Cargar otro .c" -> abre el explorador de archivos
  if (loadOtherBtn) {
    loadOtherBtn.addEventListener("click", () => {
      if (runCheckbox.checked) return;
      fileInput.click();
    });
  }

  fileInput.addEventListener("change", (e) => {
    loadSourceFile(e.target.files[0]);
    fileInput.value = "";
  });

  // Botón "LIMPIAR"
  resetBtn.addEventListener("click", () => {
    editor.value = DEFAULT_CODE;
    autosize();
    setProjectFilename("main.c");
    closePresetDrawer();
    runCheckbox.checked = false;
    setLocked(false);
    if (simExternalBtn) simExternalBtn.hidden = true;
    if (validateLibrariesBeforeCompile()) {
      editorStatus.innerHTML = `Editor restaurado a <b>main.c</b>.`;
    }
  });

  // Arrastrar y soltar (.c)
  let dragDepth = 0;
  ["dragenter", "dragover", "dragleave", "drop"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  });

  dropZone.addEventListener("dragenter", () => {
    dragDepth++;
    dropZone.classList.add("is-dragover");
  });

  dropZone.addEventListener("dragleave", () => {
    dragDepth--;
    if (dragDepth <= 0) {
      dragDepth = 0;
      dropZone.classList.remove("is-dragover");
    }
  });

  dropZone.addEventListener("drop", (e) => {
    dragDepth = 0;
    dropZone.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0];
    loadSourceFile(file);
  });

  function getActiveIsa() {
    if (document.getElementById("isa-mips").checked) return "mips";
    if (document.getElementById("isa-arm").checked) return "arm";
    return "riscv";
  }

  function getOutputText(paneName, ext) {
    const isa = getActiveIsa();
    if (paneName === "bin") {
      const rows = Array.from(
        document.querySelectorAll(`.tab-pane[data-pane="bin"] .table-wrap[data-isa="${isa}"] tbody tr`)
      );
      if (ext === "bin") {
        return rows
          .map((tr) => tr.children[1]?.textContent?.trim() || "")
          .filter(Boolean)
          .join("\n");
      }
      return rows
        .map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()).join("\t"))
        .join("\n");
    }
    const pre = document.querySelector(`.tab-pane[data-pane="${paneName}"] pre[data-isa="${isa}"]`);
    return pre ? pre.textContent : "";
  }

  function triggerDownload(filename, content) {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  // Botones de descarga (.s, .asm, .bin, .txt, .vhdl)
  document.querySelectorAll("[data-download]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pane = btn.dataset.download;
      const ext = btn.dataset.ext;
      const isa = getActiveIsa();
      const base = (activeFilename.textContent || "main.c").replace(/\.[^/.]+$/, "") || "main";
      const filename = pane === "vhdl" ? `inst_mem_${isa}.vhdl` : `${base}_${isa}.${ext}`;
      triggerDownload(filename, getOutputText(pane, ext));
    });
  });

  // Botones de copiado al portapapeles
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pane = btn.dataset.copy;
      const original = btn.textContent;
      try {
        await navigator.clipboard.writeText(getOutputText(pane, "txt"));
        btn.textContent = "✔ Copiado";
        setTimeout(() => { btn.textContent = original; }, 1500);
      } catch {
        btn.textContent = "No disponible";
        setTimeout(() => { btn.textContent = original; }, 1500);
      }
    });
  });
})();