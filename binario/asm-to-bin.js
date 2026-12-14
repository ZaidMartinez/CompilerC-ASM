(() => {
  /* -------------------------------------------------------------------
     Ensamblador de dos pasadas  ASM -> código máquina (32 bits)
     ISAs: RISC-V (subconjunto de la CPU del proyecto), MIPS32, ARMv7 A32
     Entrada:  texto ASM + ISA ("riscv" | "mips" | "arm")
     Salida:   [{ addr, bin, hex, inst }]
     ------------------------------------------------------------------- */

  const toBin32 = (num) => ((num >>> 0).toString(2)).padStart(32, "0");
  const toHex32 = (num) => ((num >>> 0).toString(16)).toUpperCase().padStart(8, "0");

  // ---------- Utilidades de inmediatos ----------
  const fitsSigned = (val, bits) => val >= -(2 ** (bits - 1)) && val <= 2 ** (bits - 1) - 1;

  // Inmediato con signo de `bits` bits -> campo en complemento a dos
  const signedBits = (val, bits) => {
    if (!fitsSigned(val, bits)) {
      throw new Error(`Inmediato fuera de rango (${bits} bits con signo): ${val}`);
    }
    return val & (2 ** bits - 1);
  };

  // Inmediato sin signo de `bits` bits
  const unsignedBits = (val, bits) => {
    if (val < 0 || val > 2 ** bits - 1) {
      throw new Error(`Inmediato fuera de rango (${bits} bits sin signo): ${val}`);
    }
    return val >>> 0;
  };

  // Acepta con o sin signo (p. ej. andi/ori/xori en MIPS admiten -32768..65535)
  const anyBits16 = (val) => {
    if (val < -32768 || val > 65535) {
      throw new Error(`Inmediato fuera de rango (16 bits): ${val}`);
    }
    return val & 0xffff;
  };

  // Constantes de 32 bits (con o sin signo) -> entero con signo de 32 bits
  const toInt32 = (v) => {
    if (v < -2147483648 || v > 4294967295) throw new Error(`Constante fuera de 32 bits: ${v}`);
    return v | 0;
  };

  function parseNumber(token) {
    const clean = String(token).replace(/^[#=]/, "").trim();
    if (/^-?0x[0-9a-fA-F]+$/i.test(clean)) {
      return clean.startsWith("-") ? -parseInt(clean.slice(1), 16) : parseInt(clean, 16);
    }
    if (/^[+-]?\d+$/.test(clean)) return parseInt(clean, 10);
    throw new Error(`Número o inmediato inválido: "${token}"`);
  }

  const isNumber = (token) => /^[#=]?[+-]?(0x[0-9a-fA-F]+|\d+)$/i.test(String(token).trim());

  function need(args, n, op) {
    if (args.length !== n) {
      throw new Error(`"${op}" espera ${n} operando(s) y recibió ${args.length}`);
    }
  }

  // Operando de memoria: "imm(reg)"  ->  { imm, reg }
  function parseMem(token) {
    const m = String(token).trim().match(/^(.*)\(\s*(.+?)\s*\)$/);
    if (!m) throw new Error(`Operando de memoria inválido: "${token}" (se espera imm(reg))`);
    const imm = m[1].trim() === "" ? 0 : parseNumber(m[1]);
    return { imm, reg: m[2] };
  }

  // Resuelve un destino de salto: etiqueta o dirección numérica
  function resolveTarget(token, symTable) {
    const t = String(token).trim();
    if (t in symTable) return symTable[t];
    if (isNumber(t)) return parseNumber(t);
    throw new Error(`Etiqueta no definida: "${t}"`);
  }

  // =====================================================================
  //  RISC-V  (subconjunto de 33 instrucciones de la CPU: sin jal/jalr/lui/auipc ni M)
  // =====================================================================
  const RV_ABI = {
    zero: 0, ra: 1, sp: 2, gp: 3, tp: 4,
    t0: 5, t1: 6, t2: 7,
    s0: 8, fp: 8, s1: 9,
    a0: 10, a1: 11, a2: 12, a3: 13, a4: 14, a5: 15, a6: 16, a7: 17,
    s2: 18, s3: 19, s4: 20, s5: 21, s6: 22, s7: 23, s8: 24, s9: 25, s10: 26, s11: 27,
    t3: 28, t4: 29, t5: 30, t6: 31
  };

  function rvReg(name) {
    const r = String(name).trim().toLowerCase();
    const m = r.match(/^x(\d+)$/);
    if (m && Number(m[1]) <= 31) return Number(m[1]);
    if (Object.prototype.hasOwnProperty.call(RV_ABI, r)) return RV_ABI[r];
    throw new Error(`Registro RISC-V inválido: "${name}"`);
  }

  const RV_R = { // op: [funct7, funct3]
    add: [0x00, 0], sub: [0x20, 0], sll: [0x00, 1], slt: [0x00, 2], sltu: [0x00, 3],
    xor: [0x00, 4], srl: [0x00, 5], sra: [0x20, 5], or: [0x00, 6], and: [0x00, 7],
    mul: [0x01, 0], mulh: [0x01, 1], mulhsu: [0x01, 2], mulhu: [0x01, 3],
    div: [0x01, 4], divu: [0x01, 5], rem: [0x01, 6], remu: [0x01, 7]
  };
  const RV_I = { addi: 0, slti: 2, sltiu: 3, xori: 4, ori: 6, andi: 7 };
  const RV_SHIFT = { slli: [0x00, 1], srli: [0x00, 5], srai: [0x20, 5] }; // [funct7, funct3]
  const RV_LOAD = { lb: 0, lh: 1, lw: 2, lbu: 4, lhu: 5 };
  const RV_STORE = { sb: 0, sh: 1, sw: 2 };
  const RV_BRANCH = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 };
  // pseudo-ramas con operandos intercambiados
  const RV_BRANCH_SWAP = { bgt: "blt", ble: "bge", bgtu: "bltu", bleu: "bgeu" };

  // ---- Lo que la CPU del proyecto NO implementa ----
  const RV_NO = {
    jal: "no hay jal: usa beq x0, x0, etiqueta (o la pseudo j etiqueta)",
    jalr: "no hay saltos indirectos", jr: "no hay saltos indirectos (jalr)", ret: "no hay saltos indirectos (jalr)",
    lui: "no hay lui: arma la constante con addi + slli + ori", auipc: "no hay auipc",
    mul: "no hay extensión M", mulh: "no hay extensión M", mulhsu: "no hay extensión M", mulhu: "no hay extensión M",
    div: "no hay extensión M", divu: "no hay extensión M", rem: "no hay extensión M", remu: "no hay extensión M",
    ecall: "no soportada", ebreak: "no soportada", fence: "no soportada"
  };
  // x28 (DEADBEEF) y x29 (CAFEBABE) están reservados: se pueden leer pero no escribir
  function rvRd(name) {
    const r = rvReg(name);
    if (r === 28 || r === 29) throw new Error(`x${r} está reservado en la CPU (no se puede usar como destino)`);
    return r;
  }
  // li sin lui: trozos de 10/11/11 bits con addi + slli + ori (o ~v y xori -1 si es más corto)
  function rvLiSteps(v) {
    if (fitsSigned(v, 12)) return [["addi", v]];
    const build = (val) => {
      const u = val >>> 0, c = [u >>> 22, (u >>> 11) & 2047, u & 2047];
      let i = c.findIndex((x) => x !== 0);
      const st = [["addi", c[i]]];
      let pend = 0;
      for (i++; i < 3; i++) {
        pend += 11;
        if (c[i] !== 0) { st.push(["slli", pend], ["ori", c[i]]); pend = 0; }
      }
      if (pend) st.push(["slli", pend]);
      return st;
    };
    const direct = build(v), inv = build(~v);
    return inv.length + 1 < direct.length ? [...inv, ["xori", -1]] : direct;
  }

  const rvR = (f7, rs2, rs1, f3, rd, op) => ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
  const rvI = (imm12, rs1, f3, rd, op) => ((imm12 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;

  function rvSizeOf(op, args) {
    if (op === "li") {
      if (args.length !== 2) return 1;
      return rvLiSteps(toInt32(parseNumber(args[1]))).length;
    }
    return 1;
  }

  // Devuelve un arreglo de palabras (las pseudo-instrucciones pueden dar 2)
  function encodeRiscv(op, args, pc, symTable) {
    if (op in RV_NO) throw new Error(`"${op}" no está soportada por la CPU: ${RV_NO[op]}`);
    if (op === "j") { need(args, 1, op); return encodeRiscv("beq", ["x0", "x0", args[0]], pc, symTable); }
    if (op in RV_R) {
      need(args, 3, op);
      const [f7, f3] = RV_R[op];
      return [rvR(f7, rvReg(args[2]), rvReg(args[1]), f3, rvRd(args[0]), 0b0110011)];
    }

    if (op in RV_I) {
      need(args, 3, op);
      const imm = signedBits(parseNumber(args[2]), 12);
      return [rvI(imm, rvReg(args[1]), RV_I[op], rvRd(args[0]), 0b0010011)];
    }

    if (op in RV_SHIFT) {
      need(args, 3, op);
      const [f7, f3] = RV_SHIFT[op];
      const shamt = unsignedBits(parseNumber(args[2]), 5);
      return [rvR(f7, shamt, rvReg(args[1]), f3, rvRd(args[0]), 0b0010011)];
    }

    if (op in RV_LOAD) {
      need(args, 2, op);
      const { imm, reg } = parseMem(args[1]);
      return [rvI(signedBits(imm, 12), rvReg(reg), RV_LOAD[op], rvRd(args[0]), 0b0000011)];
    }

    if (op in RV_STORE) {
      need(args, 2, op);
      const { imm, reg } = parseMem(args[1]);
      const i12 = signedBits(imm, 12);
      const word = (((i12 >> 5) & 0x7f) << 25) | (rvReg(args[0]) << 20) | (rvReg(reg) << 15) |
        (RV_STORE[op] << 12) | ((i12 & 0x1f) << 7) | 0b0100011;
      return [word >>> 0];
    }

    // Tipo B (incluye pseudo bgt/ble/bgtu/bleu)
    if (op in RV_BRANCH || op in RV_BRANCH_SWAP) {
      need(args, 3, op);
      let real = op;
      let a = args[0];
      let b = args[1];
      if (op in RV_BRANCH_SWAP) { real = RV_BRANCH_SWAP[op]; [a, b] = [b, a]; }
      const rs1 = rvReg(a);
      const rs2 = rvReg(b);
      const offset = resolveTarget(args[2], symTable) - pc;
      if (offset % 2 !== 0) throw new Error(`Offset de salto RISC-V no alineado: ${offset}`);
      const imm13 = signedBits(offset, 13);
      const word =
        (((imm13 >> 12) & 1) << 31) |
        (((imm13 >> 5) & 0x3f) << 25) |
        (rs2 << 20) | (rs1 << 15) |
        (RV_BRANCH[real] << 12) |
        (((imm13 >> 1) & 0xf) << 8) |
        (((imm13 >> 11) & 1) << 7) |
        0b1100011;
      return [word >>> 0];
    }

    // ---- Pseudo-instrucciones ----
    if (op === "nop") return [rvI(0, 0, 0, 0, 0b0010011)];
    if (op === "mv") { need(args, 2, op); return [rvI(0, rvReg(args[1]), 0, rvRd(args[0]), 0b0010011)]; }
    if (op === "not") { need(args, 2, op); return [rvI(0xfff, rvReg(args[1]), 4, rvRd(args[0]), 0b0010011)]; }
    if (op === "neg") { need(args, 2, op); return [rvR(0x20, rvReg(args[1]), 0, 0, rvRd(args[0]), 0b0110011)]; }
    if (op === "seqz") { need(args, 2, op); return [rvI(1, rvReg(args[1]), 3, rvRd(args[0]), 0b0010011)]; }
    if (op === "snez") { need(args, 2, op); return [rvR(0, rvReg(args[1]), 0, 3, rvRd(args[0]), 0b0110011)]; }
    if (op === "li") {
      need(args, 2, op);
      const rd = rvRd(args[0]);
      return rvLiSteps(toInt32(parseNumber(args[1]))).map(([o, n], k) => {
        if (o === "addi") return rvI(n & 0xfff, k === 0 ? 0 : rd, 0, rd, 0b0010011);
        if (o === "xori") return rvI(0xfff, rd, 4, rd, 0b0010011);
        if (o === "ori") return rvI(n & 0xfff, rd, 6, rd, 0b0010011);
        return rvR(0, n, rd, 1, rd, 0b0010011);                    // slli rd, rd, n
      });
    }

    throw new Error(`Instrucción RISC-V no soportada en ensamblador: "${op}"`);
  }

  // =====================================================================
  //  MIPS32
  // =====================================================================
  const MIPS_REGS = {
    $zero: 0, $at: 1,
    $v0: 2, $v1: 3,
    $a0: 4, $a1: 5, $a2: 6, $a3: 7,
    $t0: 8, $t1: 9, $t2: 10, $t3: 11, $t4: 12, $t5: 13, $t6: 14, $t7: 15,
    $s0: 16, $s1: 17, $s2: 18, $s3: 19, $s4: 20, $s5: 21, $s6: 22, $s7: 23,
    $t8: 24, $t9: 25,
    $k0: 26, $k1: 27,
    $gp: 28, $sp: 29, $fp: 30, $s8: 30, $ra: 31
  };

  function mipsReg(name) {
    const r = String(name).trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(MIPS_REGS, r)) return MIPS_REGS[r];
    const m = r.match(/^\$(\d+)$/);
    if (m && Number(m[1]) <= 31) return Number(m[1]);
    throw new Error(`Registro MIPS inválido: "${name}"`);
  }

  const MIPS_R3 = { // rd, rs, rt
    add: 0x20, addu: 0x21, sub: 0x22, subu: 0x23, and: 0x24, or: 0x25, xor: 0x26,
    nor: 0x27, slt: 0x2a, sltu: 0x2b
  };
  const MIPS_SHIFT_V = { sllv: 0x04, srlv: 0x06, srav: 0x07 }; // rd, rt, rs
  const MIPS_SHIFT_I = { sll: 0x00, srl: 0x02, sra: 0x03 };    // rd, rt, shamt
  const MIPS_MULDIV = { mult: 0x18, multu: 0x19, div: 0x1a, divu: 0x1b }; // rs, rt
  const MIPS_I = { addi: 0x08, addiu: 0x09, slti: 0x0a, sltiu: 0x0b, andi: 0x0c, ori: 0x0d, xori: 0x0e };
  const MIPS_LS = { lb: 0x20, lh: 0x21, lw: 0x23, lbu: 0x24, lhu: 0x25, sb: 0x28, sh: 0x29, sw: 0x2b };

  const mR = (rs, rt, rd, sh, funct) => ((rs << 21) | (rt << 16) | (rd << 11) | (sh << 6) | funct) >>> 0;
  const mI = (opc, rs, rt, imm16) => ((opc << 26) | (rs << 21) | (rt << 16) | imm16) >>> 0;

  function mipsSizeOf(op, args) {
    if (op === "li" && args.length === 2) {
      const v = toInt32(parseNumber(args[1]));
      return fitsSigned(v, 16) || (v >= 0 && v <= 0xffff) ? 1 : 2;
    }
    return 1;
  }

  function encodeMips(op, args, pc, symTable) {
    if (op in MIPS_R3) {
      need(args, 3, op);
      return [mR(mipsReg(args[1]), mipsReg(args[2]), mipsReg(args[0]), 0, MIPS_R3[op])];
    }

    // sllv rd, rt, rs  (rs = registro con la cantidad)
    if (op in MIPS_SHIFT_V) {
      need(args, 3, op);
      return [mR(mipsReg(args[2]), mipsReg(args[1]), mipsReg(args[0]), 0, MIPS_SHIFT_V[op])];
    }

    if (op in MIPS_SHIFT_I) {
      need(args, 3, op);
      const sh = unsignedBits(parseNumber(args[2]), 5);
      return [mR(0, mipsReg(args[1]), mipsReg(args[0]), sh, MIPS_SHIFT_I[op])];
    }

    // mul rd, rs, rt  (SPECIAL2, funct 0x02)
    if (op === "mul") {
      need(args, 3, op);
      return [((0x1c << 26) | (mipsReg(args[1]) << 21) | (mipsReg(args[2]) << 16) | (mipsReg(args[0]) << 11) | 0x02) >>> 0];
    }

    if (op in MIPS_MULDIV) {
      need(args, 2, op);
      return [mR(mipsReg(args[0]), mipsReg(args[1]), 0, 0, MIPS_MULDIV[op])];
    }
    if (op === "mfhi") { need(args, 1, op); return [mR(0, 0, mipsReg(args[0]), 0, 0x10)]; }
    if (op === "mflo") { need(args, 1, op); return [mR(0, 0, mipsReg(args[0]), 0, 0x12)]; }

    if (op in MIPS_I) {
      need(args, 3, op);
      const v = parseNumber(args[2]);
      const logical = op === "andi" || op === "ori" || op === "xori";
      const imm = logical ? anyBits16(v) : signedBits(v, 16);
      return [mI(MIPS_I[op], mipsReg(args[1]), mipsReg(args[0]), imm)];
    }

    if (op === "lui") {
      need(args, 2, op);
      return [mI(0x0f, 0, mipsReg(args[0]), anyBits16(parseNumber(args[1])))];
    }

    if (op in MIPS_LS) {
      need(args, 2, op);
      const { imm, reg } = parseMem(args[1]);
      return [mI(MIPS_LS[op], mipsReg(reg), mipsReg(args[0]), signedBits(imm, 16))];
    }

    if (op === "beq" || op === "bne") {
      need(args, 3, op);
      const targetPc = resolveTarget(args[2], symTable);
      const delta = targetPc - (pc + 4);
      if (delta % 4 !== 0) throw new Error(`Offset de salto MIPS no alineado: ${delta}`);
      return [mI(op === "beq" ? 0x04 : 0x05, mipsReg(args[0]), mipsReg(args[1]), signedBits(delta / 4, 16))];
    }

    if (op === "j" || op === "jal") {
      need(args, 1, op);
      const targetPc = resolveTarget(args[0], symTable);
      if (targetPc % 4 !== 0) throw new Error(`Destino de salto MIPS no alineado: ${targetPc}`);
      const addr26 = unsignedBits(Math.trunc(targetPc / 4), 26);
      return [(((op === "j" ? 0x02 : 0x03) << 26) | addr26) >>> 0];
    }

    if (op === "jr") { need(args, 1, op); return [mR(mipsReg(args[0]), 0, 0, 0, 0x08)]; }

    // ---- Pseudo-instrucciones ----
    if (op === "nop") return [0];
    if (op === "move") { need(args, 2, op); return [mR(mipsReg(args[1]), 0, mipsReg(args[0]), 0, 0x25)]; } // or rd, rs, $zero
    if (op === "li") {
      need(args, 2, op);
      const rt = mipsReg(args[0]);
      const v = toInt32(parseNumber(args[1]));
      if (fitsSigned(v, 16)) return [mI(0x09, 0, rt, v & 0xffff)];   // addiu rt, $zero, v
      if (v >= 0 && v <= 0xffff) return [mI(0x0d, 0, rt, v)];         // ori   rt, $zero, v
      return [mI(0x0f, 0, rt, (v >>> 16) & 0xffff), mI(0x0d, rt, rt, v & 0xffff)]; // lui + ori
    }

    throw new Error(`Instrucción MIPS no soportada en ensamblador: "${op}"`);
  }

  // =====================================================================
  //  ARMv7 A32
  // =====================================================================
  function armReg(name) {
    const r = String(name).trim().toLowerCase();
    const aliases = { sl: 10, fp: 11, ip: 12, sp: 13, lr: 14, pc: 15 };
    if (Object.prototype.hasOwnProperty.call(aliases, r)) return aliases[r];
    const m = r.match(/^r(\d+)$/);
    if (m && Number(m[1]) <= 15) return Number(m[1]);
    throw new Error(`Registro ARM inválido: "${name}"`);
  }
  const isArmReg = (t) => /^(r\d+|sl|fp|ip|sp|lr|pc)$/i.test(String(t).trim());

  const ARM_COND = {
    eq: 0, ne: 1, cs: 2, hs: 2, cc: 3, lo: 3, mi: 4, pl: 5, vs: 6, vc: 7,
    hi: 8, ls: 9, ge: 10, lt: 11, gt: 12, le: 13, al: 14
  };
  const CONDS = Object.keys(ARM_COND).join("|");
  const ARM_DP = { // opcode (bits 24:21)
    and: 0b0000, eor: 0b0001, sub: 0b0010, rsb: 0b0011, add: 0b0100, adc: 0b0101,
    sbc: 0b0110, rsc: 0b0111, tst: 0b1000, teq: 0b1001, cmp: 0b1010, cmn: 0b1011,
    orr: 0b1100, mov: 0b1101, bic: 0b1110, mvn: 0b1111
  };
  const ARM_SHIFT_TYPE = { lsl: 0b00, lsr: 0b01, asr: 0b10, ror: 0b11 };

  const RE_ARM_DP = new RegExp(`^(and|eor|sub|rsb|add|adc|sbc|rsc|tst|teq|cmp|cmn|orr|mov|bic|mvn|mul|lsl|lsr|asr|ror)(s)?(${CONDS})?$`);
  const RE_ARM_MEM = new RegExp(`^(ldr|str)(b)?(${CONDS})?$`);
  const RE_ARM_BR = new RegExp(`^(bl|bx|b)(${CONDS})?$`);
  const RE_ARM_NOP = new RegExp(`^nop(${CONDS})?$`);

  // Inmediato de 8 bits rotado (A32): devuelve rot<<8 | imm8, o -1 si no es codificable
  function armEncImm(value) {
    const u = value >>> 0;
    for (let r = 0; r < 32; r += 2) {
      const x = r === 0 ? u : ((u << r) | (u >>> (32 - r))) >>> 0;
      if (x <= 255) return ((r / 2) << 8) | x;
    }
    return -1;
  }

  function armImmOrThrow(value, op) {
    const enc = armEncImm(value);
    if (enc < 0) throw new Error(`Inmediato no codificable en ARM (8 bits rotado) en "${op}": ${value}`);
    return enc;
  }

  // Operando 2 (registro con desplazamiento opcional) -> bits [11:0] + flag I=0
  function armShifterOperand(tokens, op) {
    // tokens: ["rm"] | ["rm", "lsl #3"] | ["rm", "lsl rs"]
    const rm = armReg(tokens[0]);
    if (tokens.length === 1) return rm;
    if (tokens.length !== 2) throw new Error(`Operando inválido en "${op}"`);
    const m = tokens[1].trim().toLowerCase().match(/^(lsl|lsr|asr|ror)\s+(.+)$/);
    if (!m) throw new Error(`Desplazamiento inválido en "${op}": "${tokens[1]}"`);
    const type = ARM_SHIFT_TYPE[m[1]];
    if (isArmReg(m[2])) return (armReg(m[2]) << 8) | (type << 5) | 0x10 | rm;
    const n = parseNumber(m[2]);
    return armShiftImm(m[1], n, type, rm);
  }

  function armShiftImm(name, n, type, rm) {
    if (name === "lsl" && (n < 0 || n > 31)) throw new Error(`lsl: cantidad fuera de rango (0-31): ${n}`);
    if (name === "ror" && (n < 1 || n > 31)) throw new Error(`ror: cantidad fuera de rango (1-31): ${n}`);
    if ((name === "lsr" || name === "asr") && (n < 1 || n > 32)) throw new Error(`${name}: cantidad fuera de rango (1-32): ${n}`);
    return ((n & 31) << 7) | (type << 5) | rm;
  }

  function armSplitMnemonic(op) {
    let m;
    if ((m = op.match(RE_ARM_DP))) return { kind: "dp", base: m[1], s: !!m[2], cond: m[3] || "al" };
    if ((m = op.match(RE_ARM_MEM))) return { kind: "mem", base: m[1], byte: !!m[2], cond: m[3] || "al" };
    if ((m = op.match(RE_ARM_BR))) return { kind: "br", base: m[1], cond: m[2] || "al" };
    if ((m = op.match(RE_ARM_NOP))) return { kind: "nop", cond: m[1] || "al" };
    return null;
  }

  function encodeArm(op, args, pc, symTable, ctx) {
    const mn = armSplitMnemonic(op);
    if (!mn) throw new Error(`Instrucción ARM no soportada en ensamblador: "${op}"`);
    const cond = ARM_COND[mn.cond];

    if (mn.kind === "nop") return [((cond << 28) | 0x0320f000) >>> 0];

    // ---- Saltos ----
    if (mn.kind === "br") {
      if (mn.base === "bx") {
        need(args, 1, op);
        return [((cond << 28) | 0x012fff10 | armReg(args[0])) >>> 0];
      }
      need(args, 1, op);
      const delta = resolveTarget(args[0], symTable) - (pc + 8); // prefetch A32: PC + 8
      if (delta % 4 !== 0) throw new Error(`Offset de salto ARM no alineado: ${delta}`);
      const imm24 = signedBits(delta / 4, 24);
      const link = mn.base === "bl" ? 1 : 0;
      return [((cond << 28) | (0b101 << 25) | (link << 24) | imm24) >>> 0];
    }

    // ---- Carga / almacenamiento ----
    if (mn.kind === "mem") {
      const isLoad = mn.base === "ldr";
      need(args, 2, op);
      const rd = armReg(args[0]);
      const second = args[1].trim();

      // ldr rd, =valor  (pseudo-instrucción: constante en el pool literal)
      if (isLoad && second.startsWith("=")) {
        const value = parseNumber(second) >>> 0;
        // Si cabe en un mov/mvn, el ensamblador real lo sustituye
        const mv = armEncImm(value);
        if (mv >= 0) return [((cond << 28) | (0b001 << 25) | (0b1101 << 21) | (rd << 12) | mv) >>> 0];
        const nv = armEncImm(~value);
        if (nv >= 0) return [((cond << 28) | (0b001 << 25) | (0b1111 << 21) | (rd << 12) | nv) >>> 0];
        let idx = ctx.pool.indexOf(value);
        if (idx < 0) { ctx.pool.push(value); idx = ctx.pool.length - 1; }
        const offset = ctx.poolBase + idx * 4 - (pc + 8);
        if (Math.abs(offset) > 4095) throw new Error("Constante literal fuera del alcance de ldr (±4095 bytes)");
        const up = offset >= 0 ? 1 : 0;
        const word = (cond << 28) | (0b01 << 26) | (1 << 24) | (up << 23) | (1 << 20) |
          (15 << 16) | (rd << 12) | Math.abs(offset);
        return [word >>> 0];
      }

      const m = second.match(/^\[\s*([^,\]]+?)\s*(?:,\s*(.+?)\s*)?\]$/);
      if (!m) throw new Error(`Operando de memoria inválido en "${op}": "${second}"`);
      const rn = armReg(m[1]);
      let I = 0;
      let U = 1;
      let off = 0;
      if (m[2] !== undefined) {
        const o = m[2].trim();
        if (o.startsWith("#")) {
          const v = parseNumber(o);
          U = v >= 0 ? 1 : 0;
          off = unsignedBits(Math.abs(v), 12);
        } else {
          I = 1;
          const neg = o.startsWith("-");
          U = neg ? 0 : 1;
          off = armReg(o.replace(/^[+-]/, ""));
        }
      }
      const word = (cond << 28) | (0b01 << 26) | (I << 25) | (1 << 24) | (U << 23) |
        ((mn.byte ? 1 : 0) << 22) | ((isLoad ? 1 : 0) << 20) | (rn << 16) | (armReg(args[0]) << 12) | off;
      return [word >>> 0];
    }

    // ---- Procesamiento de datos, mul y desplazamientos ----
    const S = mn.s ? 1 : 0;

    if (mn.base === "mul") {
      need(args, 3, op);
      return [((cond << 28) | (S << 20) | (armReg(args[0]) << 16) | (armReg(args[2]) << 8) | 0x90 | armReg(args[1])) >>> 0];
    }

    // lsl/lsr/asr/ror rd, rm, #n|rs   ->  mov rd, rm, <shift> ...
    if (mn.base in ARM_SHIFT_TYPE) {
      need(args, 3, op);
      const rd = armReg(args[0]);
      const rm = armReg(args[1]);
      const type = ARM_SHIFT_TYPE[mn.base];
      let sh;
      if (isArmReg(args[2])) sh = (armReg(args[2]) << 8) | (type << 5) | 0x10 | rm;
      else sh = armShiftImm(mn.base, parseNumber(args[2]), type, rm);
      return [((cond << 28) | (0b1101 << 21) | (S << 20) | (rd << 12) | sh) >>> 0];
    }

    let opcode = ARM_DP[mn.base];
    const isMove = mn.base === "mov" || mn.base === "mvn";
    const isTest = mn.base === "cmp" || mn.base === "cmn" || mn.base === "tst" || mn.base === "teq";
    const nOps = isMove || isTest ? 2 : 3;
    if (args.length < nOps) throw new Error(`"${op}" espera al menos ${nOps} operandos`);

    const rd = isTest ? 0 : armReg(args[0]);
    const rn = isMove ? 0 : armReg(args[isTest ? 0 : 1]);
    const opTokens = args.slice(nOps - 1);
    const sFlag = isTest ? 1 : S;

    // Operando 2 inmediato
    if (opTokens.length === 1 && opTokens[0].trim().startsWith("#")) {
      let value = parseNumber(opTokens[0]);
      let enc = armEncImm(value);
      if (enc < 0) {
        // Igual que el ensamblador real: probar la instrucción complementaria
        const flip = { mov: ["mvn", ~value], mvn: ["mov", ~value], add: ["sub", -value], sub: ["add", -value],
          cmp: ["cmn", -value], cmn: ["cmp", -value], and: ["bic", ~value], bic: ["and", ~value] }[mn.base];
        if (flip && armEncImm(flip[1]) >= 0) { opcode = ARM_DP[flip[0]]; value = flip[1]; enc = armEncImm(value); }
      }
      if (enc < 0) armImmOrThrow(value, op);
      return [((cond << 28) | (0b001 << 25) | (opcode << 21) | (sFlag << 20) | (rn << 16) | (rd << 12) | enc) >>> 0];
    }

    const sh = armShifterOperand(opTokens, op);
    return [((cond << 28) | (opcode << 21) | (sFlag << 20) | (rn << 16) | (rd << 12) | sh) >>> 0];
  }

  // =====================================================================
  //  Análisis del texto y ensamblado en dos pasadas
  // =====================================================================

  // Divide por comas respetando [ ... ] y ( ... )
  function splitArgs(rest) {
    const out = [];
    let depth = 0;
    let cur = "";
    for (const ch of rest) {
      if (ch === "[" || ch === "(") depth++;
      if (ch === "]" || ch === ")") depth--;
      if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  }

  // OJO: en ARM "#" marca un inmediato (mov r4, #5); el comentario es "@".
  // En RISC-V y MIPS el comentario es "#".
  function stripComment(raw, isa) {
    if (isa === "arm") {
      const noAt = raw.replace(/@.*$/, "").trim();
      return noAt.startsWith("#") ? "" : noAt; // "# ..." al inicio de línea también es comentario
    }
    return raw.replace(/#.*$/, "").trim();
  }

  function parseLines(asmCode, isa) {
    const items = [];
    String(asmCode || "").split(/\r?\n/).forEach((raw, i) => {
      let line = stripComment(raw, isa);
      if (!line) return;

      // Etiquetas (pueden ir seguidas de una instrucción en la misma línea)
      let m;
      while ((m = line.match(/^([A-Za-z_.][\w.]*):\s*(.*)$/))) {
        items.push({ kind: "label", name: m[1] });
        line = m[2].trim();
      }
      if (!line) return;

      // Directivas: se ignoran, salvo .word
      if (line.startsWith(".")) {
        const w = line.match(/^\.word\s+(.+)$/i);
        if (w) {
          splitArgs(w[1]).forEach((tok) => {
            items.push({ kind: "word", value: parseNumber(tok) >>> 0, text: `.word ${tok}`, line: i + 1 });
          });
        }
        return;
      }

      const parts = line.split(/\s+/);
      const op = parts[0].toLowerCase();
      const args = splitArgs(line.slice(parts[0].length).trim());
      const text = args.length ? `${op} ${args.join(", ")}` : op;
      items.push({ kind: "instr", op, args, text, line: i + 1 });
    });
    return items;
  }

  function sizeOf(item, isa) {
    if (item.kind === "word") return 1;
    try {
      if (isa === "riscv") return rvSizeOf(item.op, item.args);
      if (isa === "mips") return mipsSizeOf(item.op, item.args);
    } catch (e) { /* el error real se reporta en la segunda pasada */ }
    return 1;
  }

  const fmtAddr = (pc) => `0x${pc.toString(16).toUpperCase().padStart(2, "0")}`;

  function assembleTwoPass(asmCode, isa) {
    if (isa !== "riscv" && isa !== "mips" && isa !== "arm") throw new Error(`ISA desconocida: ${isa}`);
    const items = parseLines(asmCode, isa);
    const symTable = Object.create(null);

    // PASADA 1: tabla de símbolos (direcciones de byte)
    let pc = 0;
    for (const item of items) {
      if (item.kind === "label") {
        if (item.name in symTable) throw new Error(`Etiqueta duplicada: "${item.name}"`);
        symTable[item.name] = pc;
      } else {
        pc += 4 * sizeOf(item, isa);
      }
    }

    // PASADA 2: codificación. En ARM el pool literal queda justo después del código
    const ctx = { pool: [], poolBase: pc };
    const rows = [];
    pc = 0;

    for (const item of items) {
      if (item.kind === "label") continue;

      let words;
      try {
        if (item.kind === "word") words = [item.value];
        else if (isa === "mips") words = encodeMips(item.op, item.args, pc, symTable);
        else if (isa === "arm") words = encodeArm(item.op, item.args, pc, symTable, ctx);
        else words = encodeRiscv(item.op, item.args, pc, symTable);
      } catch (err) {
        throw new Error(`${err.message}  [en «${item.text}»]`);
      }

      // Una pseudo-instrucción puede ocupar 2 palabras (li con constantes grandes)
      words.forEach((word32, k) => {
        rows.push({
          addr: fmtAddr(pc),
          bin: toBin32(word32),
          hex: toHex32(word32),
          inst: k === 0 ? item.text : `${item.text}  (2/2)`
        });
        pc += 4;
      });
      if (words.length > 1) rows[rows.length - words.length].inst = `${item.text}  (1/2)`;
    }

    // Pool literal de ARM (constantes de `ldr rd, =valor`)
    ctx.pool.forEach((value) => {
      rows.push({ addr: fmtAddr(pc), bin: toBin32(value), hex: toHex32(value), inst: `.word 0x${toHex32(value)}` });
      pc += 4;
    });

    return rows;
  }

  window.C2HDL.register("asmToBin", assembleTwoPass);
})();