(() => {
  const backends = {
    asmToBin: null,
  };

  const editor = document.getElementById("c-editor");
  const runCheckbox = document.getElementById("run");
  const errorBox = document.getElementById("compile-error");
  const isaRadios = document.querySelectorAll('input[name="isa"]');

  function getActiveIsa() {
    if (document.getElementById("isa-mips").checked) return "mips";
    if (document.getElementById("isa-arm").checked) return "arm";
    return "riscv";
  }

  function clearError() {
    if (!errorBox) return;
    errorBox.hidden = true;
    errorBox.textContent = "";
  }

  function showError(message) {
    if (!errorBox) return;
    errorBox.hidden = false;
    errorBox.textContent = `✖ Error de compilación: ${message}`;
  }

  function renderAsm(isa, asmText) {
    const pre = document.querySelector(`.tab-pane[data-pane="asm"] pre[data-isa="${isa}"]`);
    if (pre && typeof asmText === "string") {
      // Si el backend devuelve HTML resaltado usa innerHTML; si devuelve texto plano usa textContent
      pre.textContent = asmText;
    }
  }

  function renderBinary(isa, rows) {
    const tbody = document.querySelector(`.tab-pane[data-pane="bin"] .table-wrap[data-isa="${isa}"] tbody`);
    if (!tbody || !Array.isArray(rows)) return;
    tbody.innerHTML = rows.map(r => `
      <tr>
        <td>${r.addr}</td>
        <td>${r.bin}</td>
        <td>${r.hex}</td>
        <td>${r.inst}</td>
      </tr>
    `).join("");
  }

  function renderVhdl(isa, vhdlText) {
    const pre = document.querySelector(`.tab-pane[data-pane="vhdl"] pre[data-isa="${isa}"]`);
    if (pre && typeof vhdlText === "string") {
      pre.textContent = vhdlText;
    }
  }

  function executePipeline() {
    clearError();
    if (!runCheckbox.checked) return;

    const isa = getActiveIsa();
    const source = editor.value;

    try {
      // Etapa 1: C -> ASM
      if (typeof backends.cToAsm === "function") {
        const asmResult = backends.cToAsm(source, isa);
        const asmText = typeof asmResult === "string" ? asmResult : asmResult.asm;
        renderAsm(isa, asmText);

        // Etapa 2: ASM -> Binario 
        if (typeof backends.asmToBin === "function") {
          const binRows = backends.asmToBin(asmText, isa);
          renderBinary(isa, binRows);

          // Etapa 3: Binario -> VHDL 
          if (typeof backends.binToVhdl === "function") {
            const vhdlText = backends.binToVhdl(binRows, isa);
            renderVhdl(isa, vhdlText);
          }
        }
      }
    } catch (err) {
      showError(err.message || String(err));
    }
  }

  // Recompilar al pulsar COMPILAR o al cambiar de arquitectura con la compilación activa
  runCheckbox.addEventListener("change", executePipeline);
  isaRadios.forEach(radio => radio.addEventListener("change", executePipeline));

  // API pública para conectar módulos externos
  window.C2HDL = {
    register(stage, handler) {
      if (!(stage in backends)) {
        throw new Error(`Etapa desconocida: "${stage}"`);
      }
      backends[stage] = handler;
    },
    run: executePipeline,
    getActiveIsa
  };
})();