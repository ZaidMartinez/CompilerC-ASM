(() => {
  /* -------------------------------------------------------------------
     Pipeline C2HDL:  C -> ASM -> BINARIO -> VHDL
       cToAsm    : compiler.js     (window.C2ASM, ya incluido en la página)
       asmToBin  : asm-to-bin.js   (se registra con C2HDL.register)
       binToVhdl : generador de la ROM de instrucciones (definido aquí)
     Se procesan las 3 ISAs a la vez, así al cambiar de arquitectura la
     página ya tiene las salidas listas.
     ------------------------------------------------------------------- */
  const ISAS = ["riscv", "mips", "arm"];
  const ISA_NAMES = { riscv: "RISC-V", mips: "MIPS", arm: "ARM" };

  const backends = {
    cToAsm: null,
    asmToBin: null,
    binToVhdl: null,
  };

  const editor = document.getElementById("c-editor");
  const runCheckbox = document.getElementById("run");
  const errorBox = document.getElementById("compile-error");
  const isaRadios = document.querySelectorAll('input[name="isa"]');

  // Resultado de la última ejecución por ISA: { error: { stage, message } | null }
  let results = {};

  function getActiveIsa() {
    if (document.getElementById("isa-mips").checked) return "mips";
    if (document.getElementById("isa-arm").checked) return "arm";
    return "riscv";
  }

  const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // ---------- Caja de error (solo errores de ensamblado / VHDL) ----------
  // Los errores del código C los muestra app.js en la línea de estado del editor.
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

  function showActiveError() {
    clearError();
    const r = results[getActiveIsa()];
    if (r && r.error) {
      const simBtn = document.getElementById("btn-sim-external");
      if (simBtn) simBtn.hidden = true;
      if (r.error.stage !== "c") {
        showError(`${ISA_NAMES[getActiveIsa()]} · ${r.error.message}`);
      }
    }
  }

  // ---------- Estado "OK ✔ / ERROR ✖" de cada pestaña ----------
  function setPaneStatus(pane, ok) {
    const el = document.querySelector(`.tab-pane[data-pane="${pane}"] .pane-status`);
    if (el) el.textContent = ok ? "OK ✔" : "ERROR ✖";
  }

  // ---------- Renderizado por etapa ----------
  function renderAsm(isa, asmResult) {
    const pre = document.querySelector(`.tab-pane[data-pane="asm"] pre[data-isa="${isa}"]`);
    if (!pre) return;
    // Si el backend entrega HTML resaltado se usa innerHTML; si no, texto plano
    if (asmResult && typeof asmResult.html === "string") pre.innerHTML = asmResult.html;
    else if (typeof asmResult === "string") pre.textContent = asmResult;
    else if (asmResult && typeof asmResult.asm === "string") pre.textContent = asmResult.asm;
  }

  function binTbody(isa) {
    return document.querySelector(`.tab-pane[data-pane="bin"] .table-wrap[data-isa="${isa}"] tbody`);
  }

  function renderBinary(isa, rows) {
    const tbody = binTbody(isa);
    if (!tbody || !Array.isArray(rows)) return;
    tbody.innerHTML = rows.map((r) => `
      <tr>
        <td>${escHtml(r.addr)}</td>
        <td>${escHtml(r.bin)}</td>
        <td>${escHtml(r.hex)}</td>
        <td>${escHtml(r.inst)}</td>
      </tr>
    `).join("");
  }

  function renderBinaryMessage(isa, message) {
    const tbody = binTbody(isa);
    if (tbody) tbody.innerHTML = `<tr><td colspan="4" class="bin-error">${escHtml(message)}</td></tr>`;
  }

  // Resaltado de sintaxis VHDL (mismas clases que el resto: k, n, c)
  const VHDL_TOKEN = /(x"[0-9A-Fa-f]+")|("[^"]*")|\b(library|use|all|entity|is|port|in|out|downto|end|architecture|of|type|array|to|constant|begin|others|signal|process|function|return|if|then|elsif|else|for|loop|not|null|assert|report|severity|failure|false|true|boolean)\b|\b(\d+)\b/gi;
  function highlightVhdl(text) {
    return text.split("\n").map((line) => {
      const i = line.indexOf("--");
      const code = i >= 0 ? line.slice(0, i) : line;
      const comment = i >= 0 ? line.slice(i) : "";
      const html = escHtml(code).replace(VHDL_TOKEN, (m, hex, str, kw, num) => {
        if (hex) return `<span class="n">${hex}</span>`;
        if (str) return `<span class="l">${str}</span>`;
        if (kw) return `<span class="k">${kw}</span>`;
        return `<span class="n">${num}</span>`;
      });
      return html + (comment ? `<span class="c">${escHtml(comment)}</span>` : "");
    }).join("\n");
  }

  function renderVhdl(isa, vhdlText) {
    const pre = document.querySelector(`.tab-pane[data-pane="vhdl"] pre[data-isa="${isa}"]`);
    if (pre && typeof vhdlText === "string") pre.innerHTML = highlightVhdl(vhdlText);
  }

  function renderVhdlMessage(isa, message) {
    const pre = document.querySelector(`.tab-pane[data-pane="vhdl"] pre[data-isa="${isa}"]`);
    if (pre) pre.innerHTML = `<span class="c">${escHtml("-- " + message)}</span>`;
  }

  // ---------- Etapa 3: binario -> VHDL (plantilla MemoriaFibonacci) ----------
  // Misma entidad, puertos, funcion "binario" y proceso que la ROM del CPU.
  // SOLO cambian las palabras de 32 bits (hex) de cada programa.
  const VHDL_ENTITY = "MemoriaFibonacci";   // cambia aqui si tu CPU instancia otro nombre
  const VHDL_DEPTH = 256;
  // Palabra de relleno (NOP) de cada ISA
  const NOP_WORD = { riscv: "00000013", mips: "00000000", arm: "E320F000" };

  function generateVhdl(rows, isa) {
    if (rows.length > VHDL_DEPTH) {
      throw new Error(`el programa tiene ${rows.length} palabras y la ROM solo admite ${VHDL_DEPTH}`);
    }
    const E = VHDL_ENTITY;
    const entries = rows.map((r, i) => {
      const label = String(r.inst).replace(/\s+/g, " ").trim();
      return `        ${String(i).padStart(2)} => x"${String(r.hex).toUpperCase()}", -- ${r.addr}: ${label}`;
    });
    return [
      "library ieee;",
      "use ieee.std_logic_1164.all;",
      "use ieee.numeric_std.all;",
      "",
      `-- Programa generado por C2HDL (${ISA_NAMES[isa]}): ${rows.length} palabra(s) de 32 bits.`,
      "-- ROM combinacional de 256 palabras, direccionada por byte, sin archivos.",
      `entity ${E} is`,
      "    port (",
      "        a           : in  std_logic_vector(31 downto 0);",
      "        instruccion : out std_logic_vector(31 downto 0)",
      "    );",
      `end entity ${E};`,
      "",
      `architecture ROM of ${E} is`,
      "    type memoria_t is array (0 to 255) of std_logic_vector(31 downto 0);",
      "    constant contenido : memoria_t := (",
      ...entries,
      `        others => x"${NOP_WORD[isa]}"`,
      "    );",
      "",
      "    function binario(valor : std_logic_vector) return boolean is",
      "    begin",
      "        for i in valor'range loop",
      "            if valor(i) /= '0' and valor(i) /= '1' then",
      "                return false;",
      "            end if;",
      "        end loop;",
      "        return true;",
      "    end function;",
      "begin",
      "    process(a)",
      "    begin",
      "        instruccion <= (others => 'X');",
      "        if not binario(a) then",
      "            null;",
      "        elsif a(1 downto 0) /= \"00\" then",
      `            assert false report "${E}: direccion no alineada"`,
      "                severity failure;",
      "        elsif unsigned(a) > to_unsigned(1020, 32) then",
      `            assert false report "${E}: direccion fuera de rango"`,
      "                severity failure;",
      "        else",
      "            instruccion <= contenido(to_integer(unsigned(a(9 downto 2))));",
      "        end if;",
      "    end process;",
      `end architecture ROM;`,
      ""
    ].join("\n");
  }

  // ---------- Ejecución del flujo para una ISA ----------
  function runForIsa(isa, source) {
    // Etapa 1: C -> ASM
    let asmText;
    try {
      const asmResult = backends.cToAsm(source, isa);
      asmText = typeof asmResult === "string" ? asmResult : asmResult.asm;
      renderAsm(isa, asmResult);
    } catch (err) {
      // El error del código C ya lo muestra app.js (pestaña ASM y línea de estado)
      const where = err && err.line ? `línea ${err.line}: ` : "";
      const msg = `No hay binario: falló la compilación de C (${where}${err.message || err})`;
      renderBinaryMessage(isa, msg);
      renderVhdlMessage(isa, msg);
      setPaneStatus("bin", false);
      setPaneStatus("vhdl", false);
      return { error: { stage: "c", message: err.message || String(err) } };
    }

    // Etapa 2: ASM -> Binario
    let binRows;
    try {
      if (typeof backends.asmToBin !== "function") throw new Error("el módulo ASM → binario no está cargado");
      binRows = backends.asmToBin(asmText, isa);
      renderBinary(isa, binRows);
      setPaneStatus("bin", true);
    } catch (err) {
      const msg = err.message || String(err);
      renderBinaryMessage(isa, `Error al ensamblar: ${msg}`);
      renderVhdlMessage(isa, `No hay VHDL: falló el ensamblado (${msg})`);
      setPaneStatus("bin", false);
      setPaneStatus("vhdl", false);
      return { error: { stage: "bin", message: msg } };
    }

    // Etapa 3: Binario -> VHDL
    try {
      if (typeof backends.binToVhdl === "function") {
        renderVhdl(isa, backends.binToVhdl(binRows, isa));
        setPaneStatus("vhdl", true);
      }
    } catch (err) {
      const msg = err.message || String(err);
      renderVhdlMessage(isa, `Error al generar VHDL: ${msg}`);
      setPaneStatus("vhdl", false);
      return { error: { stage: "vhdl", message: msg } };
    }

    return { error: null };
  }

  function executePipeline() {
    clearError();
    if (!runCheckbox.checked) return;
    if (typeof backends.cToAsm !== "function") {
      showError("el compilador C → ASM no está cargado");
      return;
    }

    const source = editor.value;
    results = {};
    ISAS.forEach((isa) => { results[isa] = runForIsa(isa, source); });
    showActiveError();
  }

  // ---------- Conexión de las etapas por defecto ----------
  if (window.C2ASM && typeof window.C2ASM.compile === "function") {
    backends.cToAsm = (source, isa) => {
      const r = window.C2ASM.compile(source, isa);
      return { asm: r.text, html: r.html };
    };
  }
  backends.binToVhdl = generateVhdl;

  // ---------- Disparadores ----------
  // Compilar / reiniciar, cambio de código y carga de archivos (app.js llama a run())
  runCheckbox.addEventListener("change", executePipeline);
  editor.addEventListener("input", executePipeline);
  // Al cambiar de arquitectura solo se actualiza el mensaje de error: las 3 ISAs ya están listas
  isaRadios.forEach((radio) => radio.addEventListener("change", () => {
    if (runCheckbox.checked) showActiveError();
  }));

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