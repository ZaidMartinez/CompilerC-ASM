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
    int v0 = 9;
    int v1 = 3;
    int v2 = 7;
    int v3 = 1;
    int tmp = 0;
    for (int i = 0; i < 3; i++) {
        if (v0 > v1) { tmp = v0; v0 = v1; v1 = tmp; }
        if (v1 > v2) { tmp = v1; v1 = v2; v2 = tmp; }
        if (v2 > v3) { tmp = v2; v2 = v3; v3 = tmp; }
    }
    return v0;
}`
    },
    quicksort: {
      filename: "quicksort.c",
      code: `int main() {
    int v0 = 8;
    int v1 = 2;
    int v2 = 6;
    int v3 = 4;
    int pivote = v3;
    int tmp = 0;
    /* Particion alrededor del pivote */
    if (v0 > pivote) { tmp = v0; v0 = v3; v3 = tmp; }
    if (v1 > v3)     { tmp = v1; v1 = v3; v3 = tmp; }
    if (v2 > v3)     { tmp = v2; v2 = v3; v3 = tmp; }
    /* Ordenar sublista izquierda */
    if (v0 > v1) { tmp = v0; v0 = v1; v1 = tmp; }
    if (v1 > v2) { tmp = v1; v1 = v2; v2 = tmp; }
    if (v0 > v1) { tmp = v0; v0 = v1; v1 = tmp; }
    return v0;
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
  const runCheckbox = document.getElementById("run");
  const baseNames = document.querySelectorAll(".out-basename");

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

  editor.addEventListener("input", autosize);
  window.addEventListener("resize", autosize);

  function initialState() {
    editor.value = DEFAULT_CODE;
    runCheckbox.checked = false;
    setLocked(false);
    autosize();
  }
  initialState();
  window.addEventListener("pageshow", (e) => { if (e.persisted) initialState(); });

  // ---------- Compilador C -> ASM (compiler.js) ----------
  const ISA_NAMES = { riscv: "RISC-V", mips: "MIPS", arm: "ARM" };
  const asmStatus = document.querySelector('.tab-pane[data-pane="asm"] .pane-status');
  let lastResults = {};

  function escHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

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
    if (!r) return;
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
    } else {
      editorStatus.innerHTML = `✔ Compilado a <b>${ISA_NAMES[isa]}</b> · ${r.instructions} instrucciones · variables: ${
        r.vars.map((v) => `<code>${v.name}→${v.reg}</code>`).join(" ") || "ninguna"}`;
      if (asmStatus) asmStatus.textContent = "OK ✔";
    }
  }

  function compileAll() {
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
    setLocked(runCheckbox.checked);
    if (runCheckbox.checked) compileAll();
  });
  editor.addEventListener("input", () => { if (runCheckbox.checked) compileAll(); });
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
      editorStatus.innerHTML = `Ejemplo <b>${escHtml(preset.filename)}</b> cargado. Pulsa <b>COMPILAR</b> para generar las salidas.`;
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
    editorStatus.innerHTML = `Editor restaurado a <b>main.c</b>.`;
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
        // Solo las palabras binarias de 32 bits (una por línea)
        return rows
          .map((tr) => tr.children[1]?.textContent?.trim() || "")
          .filter(Boolean)
          .join("\n");
      }
      // Formato .txt / portapapeles: tabla legible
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