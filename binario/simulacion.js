/* -------------------------------------------------------------------
   C2HDL · Etapa 5: SIMULACIÓN
   Ejecuta las palabras de 32 bits del BINARIO (no el texto ASM), así que
   funciona con cualquier código C que el compilador y el ensamblador
   sean capaces de traducir.

   ISAs soportadas (subconjunto que genera un compilador sencillo):
     RV32I (+ mul/div/rem) · MIPS32 (sin delay slots) · ARMv7 A32
   Entrada:  rows = [{ addr, bin, hex, inst }, ...]  (salida de asm-to-bin.js)
   ------------------------------------------------------------------- */
(() => {
  "use strict";

  const MAX_STEPS = 100000;      // protección contra bucles infinitos
  const WINDOW = 150;            // filas de la traza que se dibujan a cada lado del ciclo actual
  const STACK_TOP = 0x00100000;  // valor inicial de sp
  const ISA_NAMES = { riscv: "RISC-V", mips: "MIPS", arm: "ARM" };

  const RV_ALIAS = ["zero","ra","sp","gp","tp","t0","t1","t2","s0","s1","a0","a1","a2","a3","a4","a5","a6","a7","s2","s3","s4","s5","s6","s7","s8","s9","s10","s11","t3","t4","t5","t6"];
  const MIPS_NAMES = ["$zero","$at","$v0","$v1","$a0","$a1","$a2","$a3","$t0","$t1","$t2","$t3","$t4","$t5","$t6","$t7","$s0","$s1","$s2","$s3","$s4","$s5","$s6","$s7","$t8","$t9","$k0","$k1","$gp","$sp","$fp","$ra"];
  const ARM_NAMES = ["r0","r1","r2","r3","r4","r5","r6","r7","r8","r9","r10","r11","r12","sp","lr","pc"];
  const RET_REG = { riscv: 10, mips: 2, arm: 0 };

  function regName(isa, i) {
    if (isa === "riscv") return `x${i}`;
    return isa === "mips" ? MIPS_NAMES[i] : ARM_NAMES[i];
  }
  function regAlias(isa, i) { return isa === "riscv" ? RV_ALIAS[i] : ""; }

  const hex32 = (v) => "0x" + (v >>> 0).toString(16).toUpperCase().padStart(8, "0");
  const hex2 = (v) => "0x" + (v >>> 0).toString(16).toUpperCase().padStart(2, "0");
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  /* ===================== Máquina ===================== */
  function makeMachine(isa, words) {
    const end = words.length * 4;
    const m = { isa, end, pc: 0, regs: new Int32Array(32), mem: new Map(),
                flags: { N: 0, Z: 0, C: 0, V: 0 }, hi: 0, lo: 0 };
    words.forEach((w, i) => { for (let b = 0; b < 4; b++) m.mem.set(i * 4 + b, (w >>> (8 * b)) & 255); }); // ldr =const lee el pool
    if (isa === "riscv" && STRICT_RISCV) {
      m.regs[28] = 0xDEADBEEF | 0; m.regs[29] = 0xCAFEBABE | 0;           // reservados en la CPU
    } else {
      m.regs[isa === "riscv" ? 2 : isa === "mips" ? 29 : 13] = STACK_TOP; // sp
      m.regs[isa === "riscv" ? 1 : isa === "mips" ? 31 : 14] = end;       // ra/lr: volver = fin
    }
    return m;
  }

  function memRead(m, addr, size, signed) {
    addr >>>= 0;
    let v = 0;
    for (let i = size - 1; i >= 0; i--) v = v * 256 + (m.mem.get(addr + i) || 0);
    if (size === 4) return v | 0;
    if (signed && v >= 2 ** (size * 8 - 1)) v -= 2 ** (size * 8);
    return v;
  }
  function memWrite(m, addr, size, val, log) {
    addr >>>= 0; val >>>= 0;
    for (let i = 0; i < size; i++) m.mem.set(addr + i, (val >>> (8 * i)) & 255);
    log.push({ addr, size, value: size === 4 ? val : val & ((1 << (size * 8)) - 1) });
  }
  const unsupported = (w) => { throw new Error(`instrucción no soportada (${hex32(w)})`); };
  // RISC-V: la CPU del proyecto solo implementa 33 instrucciones de RV32I (sin jal/jalr/lui/auipc/ecall ni M)
  const STRICT_RISCV = true;
  const noCpu = (w, name) => { throw new Error(`${name} no la implementa tu CPU (${hex32(w)})`); };

  /* ===================== RISC-V RV32I(+M) ===================== */
  function execRV(m, w, log, pc) {
    const r = m.regs;
    const op = w & 0x7f, rd = (w >>> 7) & 31, f3 = (w >>> 12) & 7;
    const rs1 = (w >>> 15) & 31, rs2 = (w >>> 20) & 31, f7 = w >>> 25;
    const immI = w >> 20;
    const immS = ((w >> 25) << 5) | ((w >>> 7) & 31);
    const immB = ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1);
    const immU = (w & 0xfffff000) | 0;
    const immJ = ((w >> 31) << 20) | (w & 0xff000) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 1023) << 1);
    const set = (v) => { if (rd) r[rd] = v | 0; };
    const a = r[rs1], b = r[rs2];
    m.pc = pc + 4;
    if (STRICT_RISCV) {
      if (op === 0x6f) noCpu(w, "jal"); if (op === 0x67) noCpu(w, "jalr");
      if (op === 0x37) noCpu(w, "lui"); if (op === 0x17) noCpu(w, "auipc");
      if (op === 0x73) noCpu(w, "ecall/ebreak");
      if (op === 0x33 && f7 === 1) noCpu(w, "la extensión M (mul/div/rem)");
    }

    const alu = (x, y, isImm) => {
      if (!isImm && f7 === 1) { // extensión M
        switch (f3) {
          case 0: return Math.imul(x, y);
          case 1: return Number((BigInt(x) * BigInt(y)) >> 32n) | 0;
          case 4: return y === 0 ? -1 : (x === -2147483648 && y === -1) ? x : (x / y) | 0;
          case 5: return y === 0 ? -1 : Math.floor((x >>> 0) / (y >>> 0)) | 0;
          case 6: return y === 0 ? x : (x === -2147483648 && y === -1) ? 0 : (x % y) | 0;
          case 7: return y === 0 ? x : ((x >>> 0) % (y >>> 0)) | 0;
          default: return unsupported(w);
        }
      }
      switch (f3) {
        case 0: return (!isImm && (f7 & 0x20)) ? (x - y) | 0 : (x + y) | 0;
        case 1: return x << (y & 31);
        case 2: return x < y ? 1 : 0;
        case 3: return (x >>> 0) < (y >>> 0) ? 1 : 0;
        case 4: return x ^ y;
        case 5: return (f7 & 0x20) ? x >> (y & 31) : (x >>> (y & 31)) | 0;
        case 6: return x | y;
        default: return x & y;
      }
    };

    switch (op) {
      case 0x33: set(alu(a, b, false)); break;
      case 0x13: set(alu(a, (f3 === 1 || f3 === 5) ? rs2 : immI, true)); break;
      case 0x03: {
        const ad = (a + immI) | 0;
        const v = f3 === 0 ? memRead(m, ad, 1, true) : f3 === 1 ? memRead(m, ad, 2, true)
                : f3 === 2 ? memRead(m, ad, 4) : f3 === 4 ? memRead(m, ad, 1, false)
                : f3 === 5 ? memRead(m, ad, 2, false) : unsupported(w);
        set(v); break;
      }
      case 0x23: {
        const ad = (a + immS) | 0;
        if (f3 === 0) memWrite(m, ad, 1, b, log);
        else if (f3 === 1) memWrite(m, ad, 2, b, log);
        else if (f3 === 2) memWrite(m, ad, 4, b, log);
        else unsupported(w);
        break;
      }
      case 0x63: {
        let t;
        switch (f3) {
          case 0: t = a === b; break;
          case 1: t = a !== b; break;
          case 4: t = a < b; break;
          case 5: t = a >= b; break;
          case 6: t = (a >>> 0) < (b >>> 0); break;
          case 7: t = (a >>> 0) >= (b >>> 0); break;
          default: unsupported(w);
        }
        if (t) m.pc = pc + immB;
        break;
      }
      case 0x6f: set(pc + 4); m.pc = pc + immJ; break;
      case 0x67: { const t = ((a + immI) & ~1) | 0; set(pc + 4); m.pc = t; break; }
      case 0x37: set(immU); break;
      case 0x17: set(pc + immU); break;
      case 0x73: m.pc = m.end; break; // ecall / ebreak: fin
      default: unsupported(w);
    }
    r[0] = 0;
  }

  /* ===================== MIPS32 ===================== */
  function execMIPS(m, w, log, pc) {
    const r = m.regs;
    const op = w >>> 26, rs = (w >>> 21) & 31, rt = (w >>> 16) & 31, rd = (w >>> 11) & 31;
    const sh = (w >>> 6) & 31, fn = w & 63, imm = (w << 16) >> 16, immu = w & 0xffff;
    const A = r[rs], B = r[rt];
    const set = (i, v) => { if (i) r[i] = v | 0; };
    const br = (cond) => { if (cond) m.pc = pc + 4 + (imm << 2); };
    m.pc = pc + 4;

    switch (op) {
      case 0:
        switch (fn) {
          case 0: set(rd, B << sh); break;
          case 2: set(rd, B >>> sh); break;
          case 3: set(rd, B >> sh); break;
          case 4: set(rd, B << (A & 31)); break;
          case 6: set(rd, B >>> (A & 31)); break;
          case 7: set(rd, B >> (A & 31)); break;
          case 8: m.pc = A; break;
          case 9: set(rd, pc + 4); m.pc = A; break;
          case 12: case 13: m.pc = m.end; break; // syscall / break: fin
          case 16: set(rd, m.hi); break;
          case 18: set(rd, m.lo); break;
          case 24: { const p = BigInt(A) * BigInt(B); m.lo = Number(BigInt.asIntN(32, p)); m.hi = Number(BigInt.asIntN(32, p >> 32n)); break; }
          case 25: { const p = BigInt(A >>> 0) * BigInt(B >>> 0); m.lo = Number(BigInt.asIntN(32, p)); m.hi = Number(BigInt.asIntN(32, p >> 32n)); break; }
          case 26: if (B !== 0) { m.lo = (A / B) | 0; m.hi = (A % B) | 0; } break;
          case 27: if (B !== 0) { m.lo = Math.floor((A >>> 0) / (B >>> 0)) | 0; m.hi = ((A >>> 0) % (B >>> 0)) | 0; } break;
          case 32: case 33: set(rd, A + B); break;
          case 34: case 35: set(rd, A - B); break;
          case 36: set(rd, A & B); break;
          case 37: set(rd, A | B); break;
          case 38: set(rd, A ^ B); break;
          case 39: set(rd, ~(A | B)); break;
          case 42: set(rd, A < B ? 1 : 0); break;
          case 43: set(rd, (A >>> 0) < (B >>> 0) ? 1 : 0); break;
          default: unsupported(w);
        }
        break;
      case 28: if (fn === 2) set(rd, Math.imul(A, B)); else unsupported(w); break;
      case 1: if (rt === 0) br(A < 0); else if (rt === 1) br(A >= 0); else unsupported(w); break;
      case 2: m.pc = (((pc + 4) & 0xf0000000) | ((w & 0x3ffffff) << 2)) >>> 0; break;
      case 3: r[31] = pc + 4; m.pc = (((pc + 4) & 0xf0000000) | ((w & 0x3ffffff) << 2)) >>> 0; break;
      case 4: br(A === B); break;
      case 5: br(A !== B); break;
      case 6: br(A <= 0); break;
      case 7: br(A > 0); break;
      case 8: case 9: set(rt, A + imm); break;
      case 10: set(rt, A < imm ? 1 : 0); break;
      case 11: set(rt, (A >>> 0) < (imm >>> 0) ? 1 : 0); break;
      case 12: set(rt, A & immu); break;
      case 13: set(rt, A | immu); break;
      case 14: set(rt, A ^ immu); break;
      case 15: set(rt, immu << 16); break;
      case 32: set(rt, memRead(m, A + imm, 1, true)); break;
      case 33: set(rt, memRead(m, A + imm, 2, true)); break;
      case 35: set(rt, memRead(m, A + imm, 4)); break;
      case 36: set(rt, memRead(m, A + imm, 1, false)); break;
      case 37: set(rt, memRead(m, A + imm, 2, false)); break;
      case 40: memWrite(m, A + imm, 1, B, log); break;
      case 41: memWrite(m, A + imm, 2, B, log); break;
      case 43: memWrite(m, A + imm, 4, B, log); break;
      default: unsupported(w);
    }
    r[0] = 0;
  }

  /* ===================== ARMv7 A32 ===================== */
  function condOK(c, f) {
    switch (c) {
      case 0: return !!f.Z;   case 1: return !f.Z;
      case 2: return !!f.C;   case 3: return !f.C;
      case 4: return !!f.N;   case 5: return !f.N;
      case 6: return !!f.V;   case 7: return !f.V;
      case 8: return !!f.C && !f.Z;   case 9: return !f.C || !!f.Z;
      case 10: return f.N === f.V;    case 11: return f.N !== f.V;
      case 12: return !f.Z && f.N === f.V;  case 13: return !!f.Z || f.N !== f.V;
      case 14: return true;
      default: return false;
    }
  }
  const ror32 = (v, n) => { n &= 31; return n ? ((v >>> n) | (v << (32 - n))) | 0 : v | 0; };
  function addc(a, b, cin) {
    const sum = (a >>> 0) + (b >>> 0) + cin;
    const res = (sum >>> 0) | 0;
    return [res, sum > 0xffffffff ? 1 : 0, ((~(a ^ b) & (a ^ res)) >>> 31) & 1];
  }
  // Devuelve [valor, carry]
  function shiftOp(v, type, amt, immAmt, cIn) {
    let c = cIn;
    switch (type) {
      case 0: // LSL
        if (amt === 0) return [v, c];
        if (amt < 32) return [v << amt, (v >>> (32 - amt)) & 1];
        return [0, amt === 32 ? v & 1 : 0];
      case 1: // LSR
        if (immAmt && amt === 0) amt = 32;
        if (amt === 0) return [v, c];
        if (amt < 32) return [v >>> amt | 0, (v >>> (amt - 1)) & 1];
        return [0, amt === 32 ? (v >>> 31) & 1 : 0];
      case 2: // ASR
        if (immAmt && amt === 0) amt = 32;
        if (amt === 0) return [v, c];
        if (amt < 32) return [v >> amt, (v >> (amt - 1)) & 1];
        return [v >> 31, (v >>> 31) & 1];
      default: // ROR / RRX
        if (immAmt && amt === 0) return [((cIn << 31) | (v >>> 1)) | 0, v & 1];
        if (amt === 0) return [v, c];
        amt &= 31;
        return amt === 0 ? [v, (v >>> 31) & 1] : [ror32(v, amt), (ror32(v, amt) >>> 31) & 1];
    }
  }

  function execARM(m, w, log, pc) {
    const r = m.regs, f = m.flags;
    m.pc = pc + 4;
    if (!condOK(w >>> 28, f)) return;
    const R = (i) => (i === 15 ? pc + 8 : r[i]);
    const W = (i, v) => { if (i === 15) m.pc = v & ~3; else r[i] = v | 0; };

    if ((w & 0x0ffffff0) === 0x012fff10) { m.pc = R(w & 15) & ~1; return; } // BX

    if ((w & 0x0fc000f0) === 0x00000090) { // MUL / MLA
      const Rd = (w >>> 16) & 15, Rn = (w >>> 12) & 15, Rs = (w >>> 8) & 15, Rm = w & 15;
      const res = (Math.imul(R(Rm), R(Rs)) + ((w >>> 21) & 1 ? R(Rn) : 0)) | 0;
      W(Rd, res);
      if ((w >>> 20) & 1) { f.N = res >>> 31; f.Z = res === 0 ? 1 : 0; }
      return;
    }

    const type = (w >>> 25) & 7;
    if (type <= 1) { // procesamiento de datos
      if (type === 0 && (w & 0x90) === 0x90) unsupported(w); // halfword/swap
      const opc = (w >>> 21) & 15, S = (w >>> 20) & 1;
      if (opc >= 8 && opc <= 11 && !S) unsupported(w);
      const Rn = (w >>> 16) & 15, Rd = (w >>> 12) & 15;
      let op2, sc = f.C;
      if (type === 1) {
        const rot = ((w >>> 8) & 15) * 2;
        op2 = ror32(w & 255, rot);
        if (rot) sc = (op2 >>> 31) & 1;
      } else {
        const regAmt = (w >>> 4) & 1;
        const amt = regAmt ? R((w >>> 8) & 15) & 255 : (w >>> 7) & 31;
        [op2, sc] = shiftOp(R(w & 15), (w >>> 5) & 3, amt, !regAmt, f.C);
      }
      const a = R(Rn), b = op2;
      let res, C = sc, V = f.V, arith = false, write = true;
      const ar = (x, y, ci) => { [res, C, V] = addc(x, y, ci); arith = true; };
      switch (opc) {
        case 0: res = a & b; break;
        case 1: res = a ^ b; break;
        case 2: ar(a, ~b, 1); break;
        case 3: ar(b, ~a, 1); break;
        case 4: ar(a, b, 0); break;
        case 5: ar(a, b, f.C); break;
        case 6: ar(a, ~b, f.C); break;
        case 7: ar(b, ~a, f.C); break;
        case 8: res = a & b; write = false; break;
        case 9: res = a ^ b; write = false; break;
        case 10: ar(a, ~b, 1); write = false; break;
        case 11: ar(a, b, 0); write = false; break;
        case 12: res = a | b; break;
        case 13: res = b; break;
        case 14: res = a & ~b; break;
        default: res = ~b;
      }
      if (write) W(Rd, res);
      if (S && !(write && Rd === 15)) {
        f.N = (res >>> 31) & 1; f.Z = res === 0 ? 1 : 0; f.C = C;
        if (arith) f.V = V;
      }
      return;
    }

    if (type === 2 || type === 3) { // LDR / STR
      const P = (w >>> 24) & 1, U = (w >>> 23) & 1, B = (w >>> 22) & 1, Wb = (w >>> 21) & 1, L = (w >>> 20) & 1;
      const Rn = (w >>> 16) & 15, Rd = (w >>> 12) & 15;
      const off = type === 2 ? (w & 0xfff)
        : shiftOp(R(w & 15), (w >>> 5) & 3, (w >>> 7) & 31, true, f.C)[0];
      const base = R(Rn);
      const moved = U ? (base + off) | 0 : (base - off) | 0;
      const addr = P ? moved : base;
      const storeVal = L ? 0 : R(Rd);
      if (!P || Wb) W(Rn, moved);
      if (L) W(Rd, B ? memRead(m, addr, 1, false) : memRead(m, addr, 4));
      else memWrite(m, addr, B ? 1 : 4, storeVal, log);
      return;
    }

    if (type === 4) { // LDM / STM (push / pop)
      const P = (w >>> 24) & 1, U = (w >>> 23) & 1, Wb = (w >>> 21) & 1, L = (w >>> 20) & 1;
      const Rn = (w >>> 16) & 15, list = w & 0xffff;
      let count = 0; for (let i = 0; i < 16; i++) if (list & (1 << i)) count++;
      const base = R(Rn);
      let addr = U ? (P ? base + 4 : base) : (P ? base - 4 * count : base - 4 * count + 4);
      const vals = [];
      if (!L) for (let i = 0; i < 16; i++) if (list & (1 << i)) vals.push(R(i));
      const newBase = U ? base + 4 * count : base - 4 * count;
      if (Wb && !L) W(Rn, newBase);
      let k = 0;
      for (let i = 0; i < 16; i++) {
        if (!(list & (1 << i))) continue;
        if (L) W(i, memRead(m, addr, 4)); else memWrite(m, addr, 4, vals[k++], log);
        addr += 4;
      }
      if (Wb && L && !(list & (1 << Rn))) W(Rn, newBase);
      return;
    }

    if (type === 5) { // B / BL
      const off = ((w << 8) >> 8) << 2;
      if ((w >>> 24) & 1) r[14] = pc + 4;
      m.pc = pc + 8 + off;
      return;
    }
    unsupported(w);
  }

  const EXEC = { riscv: execRV, mips: execMIPS, arm: execARM };

  /* ===================== Traza completa ===================== */
  function trace(isa, rows) {
    const words = rows.map((r) => parseInt(r.hex, 16) >>> 0);
    const m = makeMachine(isa, words);
    const nregs = isa === "arm" ? 16 : 32;
    const snap = () => Array.from(m.regs).slice(0, nregs);
    const states = [{ pc: 0, next: 0, regs: snap(), flags: { ...m.flags }, changed: [], writes: [], hex: "", text: "" }];
    let stop = { kind: "end" };

    while (true) {
      if (m.pc === m.end) break;
      if (m.pc < 0 || m.pc > m.end || (m.pc & 3)) { stop = { kind: "oob", pc: m.pc }; break; }
      if (states.length > MAX_STEPS) { stop = { kind: "limit" }; break; }
      const pc = m.pc, i = pc / 4, before = snap(), log = [];
      try {
        EXEC[isa](m, words[i], log, pc);
      } catch (e) {
        stop = { kind: "error", message: e.message, pc };
        m.pc = pc;
        break;
      }
      // Salto a sí mismo sin cambiar nada = HALT ("fin: j fin" que genera el compilador)
      if (m.pc === pc) { stop = { kind: "end", halted: true, pc }; break; }
      const regs = snap();
      const changed = [];
      regs.forEach((v, k) => { if (v !== before[k]) changed.push(k); });
      states.push({ pc, next: m.pc, regs, flags: { ...m.flags }, changed, writes: log,
                    hex: rows[i].hex, text: String(rows[i].inst).replace(/\s+/g, " ").trim() });
    }
    const last = states[states.length - 1];
    return { isa, states, stop, haltPc: stop.halted ? stop.pc : null, steps: states.length - 1,
             ret: last.regs[RET_REG[isa]], retName: regName(isa, RET_REG[isa]) + (isa === "riscv" ? "/a0" : "") };
  }

  /* ===================== Interfaz ===================== */
  const sims = {}; // isa -> { t, idx, timer }
  const okMap = {}; // isa -> true/false (resultado de la última simulación)

  function injectStyles() {
    if (document.getElementById("sim-styles")) return;
    const st = document.createElement("style");
    st.id = "sim-styles";
    st.textContent = `
.sim-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:12px}
.sim-bar button{padding:6px 11px;border-radius:6px;border:1px solid var(--line);background:var(--accent-dim);color:var(--text);font:inherit;font-size:.75rem;font-weight:700;cursor:pointer}
.sim-bar button:hover{border-color:var(--accent);filter:brightness(1.15)}
.sim-bar button:disabled{opacity:.35;cursor:not-allowed}
.sim-bar input[type=range]{flex:1;min-width:120px;accent-color:var(--accent)}
.sim-count{font-size:.78rem;color:var(--muted);white-space:nowrap}
.sim-now{padding:10px 14px;margin-bottom:12px;border:1px solid var(--line);border-radius:8px;background:rgba(0,0,0,.45);font-size:.82rem;color:var(--muted)}
.sim-now b{color:var(--accent)} .sim-now .w{color:var(--warn)}
.sim-cols{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:14px;align-items:start}
@media(max-width:1180px){.sim-cols{grid-template-columns:1fr}}
.sim-box{border:1px solid var(--line);border-radius:8px;background:rgba(0,0,0,.45);overflow:hidden}
.sim-box h4{margin:0;padding:8px 12px;font-size:.72rem;letter-spacing:.08em;color:var(--muted);border-bottom:1px solid var(--line)}
.sim-scroll{max-height:300px;overflow:auto}
.sim-tbl{width:100%;border-collapse:collapse;font-size:.76rem}
.sim-tbl th,.sim-tbl td{padding:6px 10px;text-align:left;white-space:nowrap}
.sim-tbl th{color:var(--muted);font-weight:600;position:sticky;top:0;background:#071009}
.sim-tbl tbody tr{cursor:pointer}
.sim-tbl tbody tr:hover{background:var(--accent-dim)}
.sim-tbl tr.cur{background:var(--accent-dim);outline:1px solid var(--accent);outline-offset:-1px}
.sim-tbl tr.fut{opacity:.38}
.sim-tbl td:nth-child(3){color:var(--warn)} .sim-tbl td:last-child{color:var(--accent);white-space:normal;min-width:140px}
.sim-regs{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:6px;padding:10px}
.sim-regs div{display:flex;justify-content:space-between;align-items:baseline;gap:6px;padding:5px 8px;border:1px solid var(--line);border-radius:5px;font-size:.74rem}
.sim-regs span{color:var(--muted)} .sim-regs span i{font-style:normal;opacity:.6;font-size:.66rem}
.sim-regs b{color:var(--text)} .sim-regs .z{opacity:.4}
.sim-regs .chg{background:var(--accent-dim);border-color:var(--accent)} .sim-regs .chg b{color:var(--accent)}
.sim-regs .ret{box-shadow:0 0 0 1px var(--warn) inset}
.sim-flags{display:flex;gap:8px;padding:0 10px 10px;font-size:.74rem}
.sim-flags span{padding:3px 9px;border:1px solid var(--line);border-radius:4px;color:var(--muted)} .sim-flags span.on{color:var(--accent);background:var(--accent-dim)}
.sim-msg{padding:14px;border-radius:8px;background:rgba(0,0,0,.35);color:var(--muted);font-size:.82rem}
.sim-err{color:#ffb4ae} .sim-ok{color:var(--accent)} .sim-warn{color:var(--warn)}
`;
    document.head.appendChild(st);
  }

  function effectText(t, k) {
    const s = t.states[k], prev = t.states[k - 1], parts = [];
    s.changed.forEach((i) => parts.push(`${regName(t.isa, i)} ← ${s.regs[i]}`));
    s.writes.forEach((wr) => parts.push(`mem[${hex32(wr.addr)}] ← ${wr.value}`));
    if (t.isa === "arm") {
      const a = prev.flags, b = s.flags;
      if (a.N !== b.N || a.Z !== b.Z || a.C !== b.C || a.V !== b.V) parts.push(`NZCV=${b.N}${b.Z}${b.C}${b.V}`);
    }
    if (s.next !== s.pc + 4) parts.push(`PC → ${hex2(s.next)}`);
    return parts.join(" · ") || "—";
  }

  function memoryView(t, idx) {
    const bytes = new Map(), words = new Set();
    for (let k = 1; k <= idx; k++) {
      t.states[k].writes.forEach((wr) => {
        for (let i = 0; i < wr.size; i++) {
          bytes.set(wr.addr + i, (wr.value >>> (8 * i)) & 255);
          words.add(Math.floor((wr.addr + i) / 4) * 4);
        }
      });
    }
    return [...words].sort((a, b) => a - b).map((a) => {
      let v = 0;
      for (let i = 3; i >= 0; i--) v = v * 256 + (bytes.get(a + i) || 0);
      return [a, v | 0];
    });
  }

  function render(isa) {
    const root = document.querySelector(`.tab-pane[data-pane="sim"] .sim-dyn[data-isa="${isa}"]`);
    const sim = sims[isa];
    if (!root || !sim) return;
    const { t, idx } = sim, N = t.steps, s = t.states[idx];

    if (N === 0 && t.stop.kind === "end") {
      root.innerHTML = `<p class="sim-msg">El programa no tiene instrucciones que simular.</p>`;
      return;
    }

    const retIdx = RET_REG[isa];
    const rows = [];
    const from = Math.max(1, idx - WINDOW), to = Math.min(N, idx + WINDOW);
    if (from > 1) rows.push(`<tr style="cursor:default"><td colspan="5" class="sim-warn">… ${from - 1} ciclo(s) anteriores (usa la barra o ◀ para verlos)</td></tr>`);
    for (let k = from; k <= to; k++) {
      const x = t.states[k];
      rows.push(`<tr data-a="goto" data-i="${k}" class="${k === idx ? "cur" : k > idx ? "fut" : ""}">
        <td>${k}</td><td>${hex2(x.pc)}</td><td>${x.hex}</td><td>${esc(x.text)}</td><td>${esc(effectText(t, k))}</td></tr>`);
    }
    if (to < N) rows.push(`<tr style="cursor:default"><td colspan="5" class="sim-warn">… ${N - to} ciclo(s) siguientes</td></tr>`);
    if (t.stop.kind !== "end") {
      const msg = t.stop.kind === "limit" ? `se alcanzó el límite de ${MAX_STEPS} ciclos (¿bucle infinito?)`
        : t.stop.kind === "oob" ? `PC fuera de la memoria de instrucciones (${hex32(t.stop.pc)})`
        : `${hex2(t.stop.pc)}: ${t.stop.message}`;
      rows.push(`<tr><td colspan="5" class="sim-err">✖ ${esc(msg)}</td></tr>`);
    }

    const regsHtml = s.regs.map((v, i) => {
      if (isa === "arm" && i === 15) return "";
      const al = regAlias(isa, i);
      const cls = [v === 0 ? "z" : "", s.changed.includes(i) && idx > 0 ? "chg" : "", i === retIdx ? "ret" : ""].join(" ");
      return `<div class="${cls}" title="${hex32(v)}"><span>${regName(isa, i)}${al ? ` <i>${al}</i>` : ""}</span><b>${v}</b></div>`;
    }).join("");

    const flagsHtml = isa === "arm"
      ? `<div class="sim-flags">${["N", "Z", "C", "V"].map((f) => `<span class="${s.flags[f] ? "on" : ""}">${f}=${s.flags[f]}</span>`).join("")}</div>` : "";

    const mem = memoryView(t, idx);
    const memHtml = mem.length
      ? `<table class="sim-tbl"><thead><tr><th>Dirección</th><th>Valor</th><th>Hex</th></tr></thead><tbody>${
          mem.slice(0, 24).map(([a, v]) => `<tr style="cursor:default"><td>${hex32(a)}</td><td>${v}</td><td>${hex32(v)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="sim-msg" style="margin:10px">Sin escrituras en memoria todavía.</p>`;

    const now = idx === 0
      ? (isa === "riscv" && STRICT_RISCV
          ? `Estado inicial · registros en 0 · x28=0xDEADBEEF · x29=0xCAFEBABE (reservados en tu CPU)`
          : `Estado inicial · sp=${hex32(STACK_TOP)} · ${t.isa === "arm" ? "lr" : "ra"}=${hex2(N * 4)} (dirección de fin)`)
      : `Ciclo <b>${idx}</b> · PC=<b>${hex2(s.pc)}</b> · INST=<span class="w">${s.hex}</span> · <b>${esc(s.text)}</b> · siguiente PC=${hex2(s.next)}`;

    const finalV = t.states[N].regs[retIdx];
    const verdict = t.stop.kind === "end"
      ? `<span class="sim-ok">✔ programa terminado en ${N} ciclo(s)${t.haltPc !== null ? ` (HALT en ${hex2(t.haltPc)})` : ""}</span> · valor de retorno (<b>${esc(t.retName)}</b>) = <b>${finalV}</b> (${hex32(finalV)})`
      : `<span class="sim-warn">⚠ ejecución detenida tras ${N} ciclo(s)</span> · ${esc(t.retName)} = ${finalV}`;

    root.innerHTML = `
      <div class="sim-bar">
        <button data-a="first" ${idx === 0 ? "disabled" : ""}>⏮ INICIO</button>
        <button data-a="prev" ${idx === 0 ? "disabled" : ""}>◀</button>
        <button data-a="play">${sim.timer ? "⏸ PAUSA" : "▶ AUTO"}</button>
        <button data-a="next" ${idx === N ? "disabled" : ""}>PASO ▶</button>
        <button data-a="last" ${idx === N ? "disabled" : ""}>FIN ⏭</button>
        <input type="range" data-a="seek" min="0" max="${N}" value="${idx}" aria-label="Ciclo">
        <span class="sim-count">Ciclo ${idx} / ${N}</span>
      </div>
      <div class="sim-now">${now}</div>
      <div class="sim-cols">
        <div class="sim-box"><h4>TRAZA DE EJECUCIÓN · clic en una fila para saltar</h4>
          <div class="sim-scroll"><table class="sim-tbl"><thead><tr><th>Ciclo</th><th>PC</th><th>INST</th><th>Instrucción</th><th>Efecto</th></tr></thead><tbody>${rows.join("")}</tbody></table></div></div>
        <div>
          <div class="sim-box"><h4>REGISTROS (ciclo ${idx})</h4><div class="sim-regs">${regsHtml}</div>${flagsHtml}</div>
          <div class="sim-box" style="margin-top:14px"><h4>MEMORIA DE DATOS</h4><div class="sim-scroll">${memHtml}</div></div>
        </div>
      </div>
      <p class="verdict">${verdict}</p>`;

    // Mantener la fila actual visible dentro de la traza
    const cur = root.querySelector("tr.cur"), box = root.querySelector(".sim-scroll");
    if (cur && box) {
      const off = cur.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      box.scrollTop = Math.max(0, off - box.clientHeight / 2);
    }
  }

  function stopTimer(sim) { if (sim.timer) { clearInterval(sim.timer); sim.timer = null; } }

  function bindEvents(isa) {
    const root = document.querySelector(`.tab-pane[data-pane="sim"] .sim-dyn[data-isa="${isa}"]`);
    if (!root || root.dataset.bound) return;
    root.dataset.bound = "1";
    const go = (i) => { const s = sims[isa]; s.idx = Math.max(0, Math.min(s.t.steps, i)); render(isa); };
    root.addEventListener("click", (e) => {
      const el = e.target.closest("[data-a]");
      const s = sims[isa];
      if (!el || !s || el.dataset.a === "seek") return;
      const a = el.dataset.a;
      if (a !== "play") stopTimer(s);
      if (a === "first") go(0);
      else if (a === "prev") go(s.idx - 1);
      else if (a === "next") go(s.idx + 1);
      else if (a === "last") go(s.t.steps);
      else if (a === "goto") go(+el.dataset.i);
      else if (a === "play") {
        if (s.timer) { stopTimer(s); render(isa); return; }
        if (s.idx >= s.t.steps) s.idx = 0;
        s.timer = setInterval(() => {
          if (s.idx >= s.t.steps) { stopTimer(s); render(isa); return; }
          s.idx++; render(isa);
        }, 450);
        render(isa);
      }
    });
    root.addEventListener("input", (e) => {
      if (e.target.dataset.a === "seek") { stopTimer(sims[isa]); go(+e.target.value); }
    });
  }

  // Al cambiar de ISA o de pestaña, re-dibujar para centrar la traza (estaba oculta)
  function rerenderVisible() {
    const isa = document.getElementById("isa-mips").checked ? "mips" : document.getElementById("isa-arm").checked ? "arm" : "riscv";
    if (sims[isa]) render(isa);
  }
  if (typeof document !== "undefined") {
    document.querySelectorAll('input[name="isa"], input[name="tab"]').forEach((r) => r.addEventListener("change", rerenderVisible));
  }

  // Punto de entrada para el pipeline: (binRows, isa)
  function simulate(rows, isa) {
    if (sims[isa]) stopTimer(sims[isa]);
    const t = trace(isa, rows);
    okMap[isa] = t.stop.kind === "end";
    sims[isa] = { t, idx: t.steps, timer: null }; // se muestra el estado final; "INICIO" permite repetirlo
    if (typeof document !== "undefined") { injectStyles(); bindEvents(isa); render(isa); }
    return { error: t.stop.kind === "end" ? null : t.stop, trace: t };
  }

  function message(isa, text) {
    okMap[isa] = false;
    if (sims[isa]) { stopTimer(sims[isa]); delete sims[isa]; }
    const root = document.querySelector(`.tab-pane[data-pane="sim"] .sim-dyn[data-isa="${isa}"]`);
    if (root) { injectStyles(); root.innerHTML = `<p class="sim-msg">${esc(text)}</p>`; }
  }

  /* ---------- Conexión autónoma con la página ----------
     Observa las tablas de la pestaña BINARIO: cada vez que el pipeline las
     regenera (compilar, escribir, cargar archivo o ejemplo) se vuelve a simular.
     Así no depende de la versión de pipeline.js / app.js. */
  const ISAS = ["riscv", "mips", "arm"];

  function binBody(isa) {
    return document.querySelector(`.tab-pane[data-pane="bin"] .table-wrap[data-isa="${isa}"] tbody`);
  }
  function activeIsa() {
    return document.getElementById("isa-mips").checked ? "mips" : document.getElementById("isa-arm").checked ? "arm" : "riscv";
  }
  function updateStatus() {
    const el = document.querySelector('.tab-pane[data-pane="sim"] .pane-status');
    if (el && okMap[activeIsa()] !== undefined) el.textContent = okMap[activeIsa()] ? "OK ✔" : "ERROR ✖";
  }

  function syncIsa(isa) {
    const tb = binBody(isa);
    if (!tb) return;
    const trs = [...tb.querySelectorAll("tr")];
    const err = tb.querySelector(".bin-error");
    if (err || !trs.length) {
      message(isa, "No hay simulación: " + (err ? err.textContent.trim() : "sin binario"));
      return;
    }
    const rows = trs.map((tr) => {
      const c = tr.children;
      return { addr: c[0].textContent.trim(), bin: c[1].textContent.trim(), hex: c[2].textContent.trim(), inst: c[3].textContent.trim() };
    });
    try { simulate(rows, isa); }
    catch (e) { message(isa, "Error en la simulación: " + (e.message || e)); }
  }

  function syncAll() { ISAS.forEach(syncIsa); updateStatus(); }

  function init() {
    injectStyles();
    document.querySelectorAll('input[name="isa"]').forEach((r) => r.addEventListener("change", updateStatus));

    // Modo 1 (integrado): si pipeline.js tiene la etapa "simulate", el pipeline nos llama.
    try { window.C2HDL.register("simulate", simulate); return; } catch (e) { /* no existe el hueco */ }

    // Modo 2 (autónomo): observar la tabla BINARIO y simular cuando se regenera.
    ISAS.forEach((isa) => {
      const tb = binBody(isa);
      if (tb) new MutationObserver(() => { syncIsa(isa); updateStatus(); }).observe(tb, { childList: true });
    });
    if (document.getElementById("run") && document.getElementById("run").checked) syncAll();
  }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  }

  const api = { simulate, trace, message, ISA_NAMES };
  if (typeof window !== "undefined") window.C2SIM = api;
  if (typeof module !== "undefined") module.exports = api;
})();