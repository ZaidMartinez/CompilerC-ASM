(() => {
  const DEFAULT_CODE = `int main() {
    int a = 5;
    int b = 3;
    int c = a + b;
    return c;
}`;

  const editor = document.getElementById("c-editor");
  const fileInput = document.getElementById("c-file-input");
  const uploadBtn = document.getElementById("btn-upload");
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

  function setLocked(locked) {
    editor.readOnly = locked;
    uploadBtn.disabled = locked;
    resetBtn.disabled = locked;
    dropZone.classList.toggle("is-locked", locked);
  }

  editor.addEventListener("input", autosize);
  window.addEventListener("resize", autosize);

  // Estado inicial: código por defecto y SIN compilar (también al recargar o volver
  // con "atrás", donde el navegador suele restaurar el checkbox y el texto anteriores)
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

  function updateStatus() {
    const isa = activeIsa();
    const r = lastResults[isa];
    if (!r) return;
    if (r.error) {
      const where = r.error.line ? `Línea ${r.error.line}: ` : "";
      editorStatus.innerHTML = `✖ <b>${ISA_NAMES[isa]}</b> · ${where}${escHtml(r.error.message)}`;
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
        const where = err.line ? `línea ${err.line}: ` : "";
        const cc = isa === "arm" ? "@" : "#";
        pre.innerHTML = `<span class="c">${cc} ERROR ${escHtml(where + err.message)}</span>`;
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
    if (!file || runCheckbox.checked) return; // editor bloqueado
    const validExt = /\.(c|h|txt)$/i.test(file.name);
    if (!validExt) {
      editorStatus.innerHTML = `Formato no válido (<b>${file.name}</b>). Usa un archivo <code>.c</code>.`;
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      editor.value = e.target.result;
      autosize();
      setProjectFilename(file.name);
      // Activa automáticamente el flujo de compilación al cargar un archivo
      runCheckbox.checked = true;
      setLocked(true);
      compileAll();
      if (window.C2HDL) window.C2HDL.run(); // ASM -> binario -> VHDL
    };
    reader.readAsText(file, "UTF-8");
  }

  // Botón "CARGAR .C"
  uploadBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", (e) => {
    loadSourceFile(e.target.files[0]);
    fileInput.value = "";
  });

  // Botón "LIMPIAR"
  resetBtn.addEventListener("click", () => {
    editor.value = DEFAULT_CODE;
    autosize();
    setProjectFilename("main.c");
    runCheckbox.checked = false;
    setLocked(false);
    editorStatus.innerHTML = `Editor restaurado a <b>main.c</b>.`;
  });

  // Arrastrar y soltar (.c) en el recuadro del editor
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

  // Obtener ISA activa y texto de salida visible
  function getActiveIsa() {
    if (document.getElementById("isa-mips").checked) return "mips";
    if (document.getElementById("isa-arm").checked) return "arm";
    return "riscv";
  }

  function getOutputText(paneName) {
    const isa = getActiveIsa();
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

  // Botones de descarga (.s, .asm, .vhdl)
  document.querySelectorAll("[data-download]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pane = btn.dataset.download;
      const ext = btn.dataset.ext;
      const isa = getActiveIsa();
      const base = (activeFilename.textContent || "main.c").replace(/\.[^/.]+$/, "") || "main";
      const filename = pane === "vhdl" ? `inst_mem_${isa}.vhdl` : `${base}_${isa}.${ext}`;
      triggerDownload(filename, getOutputText(pane));
    });
  });

  // Botones de copiado al portapapeles
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pane = btn.dataset.copy;
      const original = btn.textContent;
      try {
        await navigator.clipboard.writeText(getOutputText(pane));
        btn.textContent = "✔ Copiado";
        setTimeout(() => { btn.textContent = original; }, 1500);
      } catch {
        btn.textContent = "No disponible";
        setTimeout(() => { btn.textContent = original; }, 1500);
      }
    });
  });
})();